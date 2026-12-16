//! TWSE API 共用存取層 — headers、欄位解析、全域併發限制。
//! 所有 www.twse.com.tw 請求一律經過 `fetch_json`（semaphore = 1）避免被 rate limit。

use crate::{
    errors::AppError,
    structs::stocks::StockDayAvgResponse,
    utils::reqwest::{read_json, send_checked},
};
use chrono::NaiveDate;
use reqwest::{header, Client, RequestBuilder};
use serde::Deserialize;
use std::sync::LazyLock;
use tokio::{
    sync::{Semaphore, SemaphorePermit},
    time::{timeout_at, Instant},
};

static TWSE_SEMAPHORE: LazyLock<Semaphore> = LazyLock::new(|| Semaphore::new(1));

/// 通用 TWSE JSON 回應（stat + 欄名 + 二維字串表格）
#[derive(Deserialize)]
pub struct TwseResponse {
    pub stat: String,
    /// 欄名。解析時依名稱找索引，TWSE 改欄位順序才會被發現，而不是靜默讀錯欄
    #[serde(default)]
    pub fields: Vec<String>,
    pub data: Option<Vec<Vec<String>>>,
}

impl TwseResponse {
    /// 依欄名取索引；任一欄不存在回 None（= 上游改版，呼叫端要當成失敗而非「沒資料」）
    pub fn field_indices<const N: usize>(&self, names: [&str; N]) -> Option<[usize; N]> {
        let mut out = [0; N];
        for (slot, name) in out.iter_mut().zip(names) {
            *slot = self.fields.iter().position(|f| f.trim() == name)?;
        }
        Some(out)
    }

    /// TWSE 查無資料時 stat 不是 "OK" 而是這句話 —— 它是正常的「確認過沒有」，不是錯誤
    pub fn is_no_data(&self) -> bool {
        self.stat.contains("沒有符合條件的資料")
    }
}

/// 帶瀏覽器 headers 的 GET（TWSE 對沒有 UA / Referer 的請求不友善）
fn get(client: &Client, url: &str) -> RequestBuilder {
    client
        .get(url)
        .header(header::USER_AGENT, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36")
        .header(header::ACCEPT, "application/json, text/javascript, */*; q=0.01")
        .header(header::ACCEPT_LANGUAGE, "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7")
        .header(header::REFERER, "https://www.twse.com.tw/")
}

/// TWSE 數值欄位解析 — 處理千分位逗號與 "--"/"-" 空值
pub fn parse_f64(s: &str) -> Option<f64> {
    let clean = s.trim().replace(",", "");
    if clean.is_empty() || clean == "--" || clean == "-" {
        return None;
    }
    clean.parse().ok()
}

pub async fn fetch_json<T: serde::de::DeserializeOwned>(
    client: &Client,
    url: &str,
) -> Result<T, AppError> {
    let _permit = TWSE_SEMAPHORE.acquire().await.expect("semaphore closed");
    read_json(send_checked(get(client, url)).await?).await
}

/// 排隊等 TWSE 通道，到 `start_by` 還沒輪到就回 `None`。
async fn permit_before(
    semaphore: &'static Semaphore,
    start_by: Instant,
) -> Option<SemaphorePermit<'static>> {
    let permit = timeout_at(start_by, semaphore.acquire()).await.ok()?;
    Some(permit.expect("semaphore closed"))
}

/// 互動端點用的 [`fetch_json`]：到 `start_by` 還沒輪到就不送、回 `Ok(None)`。
///
/// 只限制「開始」的時間，已送出的請求照樣跑完 —— 呼叫端等不等是它自己的事。
async fn fetch_json_before<T: serde::de::DeserializeOwned>(
    client: &Client,
    url: &str,
    start_by: Instant,
) -> Result<Option<T>, AppError> {
    let Some(_permit) = permit_before(&TWSE_SEMAPHORE, start_by).await else {
        return Ok(None);
    };
    read_json(send_checked(get(client, url)).await?)
        .await
        .map(Some)
}

/// 取得 CSV / 純文字回應（沿用 TWSE headers + 全域 semaphore）
pub async fn fetch_text(client: &Client, url: &str) -> Result<String, AppError> {
    let _permit = TWSE_SEMAPHORE.acquire().await.expect("semaphore closed");
    Ok(send_checked(get(client, url)).await?.text().await?)
}

/// 月成交資訊（STOCK_DAY）— month 取該月任一日。`start_by` 見 [`fetch_json_before`]
pub async fn fetch_stock_day(
    client: &Client,
    stock_code: &str,
    month: NaiveDate,
    start_by: Instant,
) -> Result<Option<TwseResponse>, AppError> {
    let url = format!(
        "https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date={}&stockNo={}&response=json",
        month.format("%Y%m01"),
        stock_code
    );
    fetch_json_before(client, &url, start_by).await
}

/// 月平均收盤價（STOCK_DAY_AVG）
pub async fn fetch_stock_day_avg(
    client: &Client,
    stock_no: &str,
    date: NaiveDate,
) -> Result<StockDayAvgResponse, AppError> {
    let url = format!(
        "https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY_AVG?date={}&stockNo={}&response=json&_={}",
        date.format("%Y%m%d"),
        stock_no,
        timestamp_millis()
    );
    fetch_json(client, &url).await
}

/// 除權除息（TWT49U）。`start_by` 見 [`fetch_json_before`]
pub async fn fetch_ex_rights(
    client: &Client,
    start: &str,
    end: &str,
    start_by: Instant,
) -> Result<Option<TwseResponse>, AppError> {
    let url = format!(
        "https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate={}&endDate={}&response=json",
        start, end
    );
    fetch_json_before(client, &url, start_by).await
}

fn timestamp_millis() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("Time went backwards")
        .as_millis()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[tokio::test]
    async fn permit_before_gives_up_when_the_queue_is_busy() {
        static BUSY: Semaphore = Semaphore::const_new(1);
        let held = BUSY.acquire().await.expect("semaphore closed");
        let soon = || Instant::now() + Duration::from_millis(30);

        assert!(permit_before(&BUSY, soon()).await.is_none());
        drop(held);
        assert!(permit_before(&BUSY, soon()).await.is_some());
    }
}
