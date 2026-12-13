//! 排程驅動的股票資料流程。`jobs/` 只負責觸發時機與重試策略，判斷與寫入都在這裡 ——
//! 哪天後台要加「立即重跑」按鈕，呼叫同一支函式即可，不必從 job 複製一份。
//!
//! 資料流（見 ARCHITECTURE.md「stock_changes 資料流」）：
//! `fetch_buyback_periods`（mopsov 庫藏股計畫）→ `sync_buyback_to_pending`（轉成 pending stock_changes）
//! → `consume_one_pending_change`（算區間漲跌）；`backfill_one_start_price` 另外補庫藏股起始日收盤價。

use super::{
    get_buyback_stock_raw_html_string, get_stock_change_info, get_stock_day_avg_or_none,
    parse_buyback_stock_raw_html, parse_stock_day_avg_response,
};
use crate::{
    errors::{AppError, RequestError},
    repositories::stocks as repo,
    services::email::send_notification,
    state::AppState,
    structs::ws::WsEvent,
    utils::date::{taipei_today, to_roc_compact},
};
use chrono::{Duration, Months};
use sqlx::{Pool, Postgres};

/// 抓近半年到未來三個月的庫藏股計畫並寫入 `stock_buyback_periods`。
pub async fn fetch_buyback_periods(state: &AppState) -> Result<(), AppError> {
    let today = taipei_today();
    let six_months_ago = today - Duration::days(180);
    // NaiveDate 加 3 個月實務上不會溢位，但同函式其他錯誤都走 Result，這裡不該是唯一的 panic 點
    let three_months_later = today.checked_add_months(Months::new(3)).unwrap_or(today);
    let start = to_roc_compact(six_months_ago);
    let end = to_roc_compact(three_months_later);

    let html = get_buyback_stock_raw_html_string(state.get_http_client(), &start, &end).await?;
    let records = parse_buyback_stock_raw_html(html);
    tracing::info!(
        "parsed {} buyback records ({} ~ {})",
        records.len(),
        start,
        end
    );
    let n = repo::bulk_insert_stock_buyback_periods(state.get_pool(), &records).await?;
    tracing::info!("bulk_insert_stock_buyback_periods inserted {} rows", n);
    Ok(())
}

/// 有新的未來庫藏股就寄一封通知。沒有新資料時提早 return，所以抓取失敗時是 no-op，
/// 而上一輪插入成功但通知失敗的情況還能補寄。
pub async fn notify_new_future_buybacks(state: &AppState) {
    let new_records = match repo::get_new_future_buybacks(state.get_pool()).await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("get_new_future_buybacks fail: {:?}", e);
            return;
        }
    };

    if new_records.is_empty() {
        return;
    }

    let lines: Vec<String> = new_records
        .iter()
        .map(|r| format!("{}: {} ~ {}", r.stock_no, r.start_date, r.end_date))
        .collect();
    let body = format!(
        "新增 {} 筆未來庫藏股：\n\n{}",
        new_records.len(),
        lines.join("\n")
    );

    let settings = state.get_settings();
    // 沒有「已通知」欄可標，所以寄失敗這裡也無從補寄（`send_to` 已記 ERROR）。
    // 需要補寄的話得先給 `stock_buyback_periods` 加 notified 欄，比照 gov_tenders。
    let _ = send_notification(&settings, "新庫藏股通知", body).await;
}

/// 庫藏股期間同步為 pending stock_changes，回傳新增筆數。
pub async fn sync_buyback_to_pending(pool: &Pool<Postgres>) -> Result<u64, AppError> {
    repo::sync_buyback_periods_to_pending(pool).await
}

/// 補一筆缺起始日收盤價的庫藏股期間（最舊的那筆；一次一筆避免 TWSE 限流）。
pub async fn backfill_one_start_price(state: &AppState) {
    let pool = state.get_pool();
    let client = state.get_http_client();

    let no_start_price_data = match repo::get_buybacks_missing_start_price(pool).await {
        Ok(data) => data,
        Err(e) => {
            tracing::error!("get_buybacks_missing_start_price fail: {:?}", e);
            return;
        }
    };

    let Some(data) = no_start_price_data.into_iter().next() else {
        return;
    };

    let avg_response = match get_stock_day_avg_or_none(client, &data.stock_no, data.start_date)
        .await
    {
        Ok(Some(r)) => r,
        // TWSE 確認這個月沒有（上櫃 / 轉上市前）：不記下來的話這筆每分鐘被重撿，
        // 排在後面的期間全部補不到。其他錯誤可能是暫時的，走下面那支、下一分鐘重試。
        Ok(None) => {
            tracing::warn!(
                "TWSE 查無起始日收盤價，標記不再回補 stock_no={} start_date={}（上櫃 / 轉上市前，系統只接 TWSE）",
                data.stock_no,
                data.start_date
            );
            if let Err(e) =
                repo::mark_buyback_start_price_unavailable(pool, &data.stock_no, data.start_date)
                    .await
            {
                tracing::error!(
                    "mark_buyback_start_price_unavailable fail stock_no={}: {:?}",
                    data.stock_no,
                    e
                );
            }
            return;
        }
        Err(e) => {
            // `{:?}`：AppError 的 Display 只有分類字串，原因在 source 裡
            tracing::error!(
                "get_stock_day_avg fail stock_no={} date={}: {:?}",
                data.stock_no,
                data.start_date,
                e
            );
            return;
        }
    };

    let new_stock_closing_prices = parse_stock_day_avg_response(avg_response, &data.stock_no);

    if let Err(e) = repo::upsert_stock_closing_prices(pool, &new_stock_closing_prices).await {
        tracing::error!(
            "upsert_stock_closing_prices fail stock_no={} date={}: {:?}",
            data.stock_no,
            data.start_date,
            e
        );
        return;
    }

    tracing::info!(
        "{} {} upsert_stock_closing_prices success",
        data.stock_no,
        data.start_date
    );
}

/// 消費一筆到期的 pending stock_change：算區間漲跌、寫回、廣播給後台。
///
/// 失敗分兩種：`InvalidContent`（TWSE 明確給了不可用的資料）標 failed 不再撿；
/// 其他（含 `UpstreamError`：TWSE 5xx、被擋、連不上）留在 pending，下一分鐘重試。
pub async fn consume_one_pending_change(state: &AppState) {
    let pool = state.get_pool();
    let client = state.get_http_client();

    let pending_stock = match repo::get_one_pending_stock_change(pool).await {
        Ok(Some(stock)) => stock,
        Ok(None) => return,
        Err(err) => {
            tracing::error!("failed to fetch pending stock change: {:?}", err);
            return;
        }
    };

    let stock_info = match get_stock_change_info(pool, client, &pending_stock).await {
        Ok(info) => info,
        Err(err) => {
            let is_data_error = matches!(
                &err,
                AppError::RequestError(RequestError::InvalidContent(_))
            );
            if is_data_error {
                // 這一筆從此是 failed（不會再被 pending 迴圈撿起），而失敗的**原因**只存在
                // 這個 err 裡 —— 不記的話 DB 只剩一個 status=failed，事後查不出為什麼。
                tracing::warn!(
                    "stock_change 判定資料錯誤，標記 failed stock_no={} 原因={:?}",
                    pending_stock.stock_no,
                    err
                );
                if let Err(e) = repo::update_stock_change_failed(pool, &pending_stock).await {
                    tracing::error!(
                        "update_stock_change_failed stock_no={}: {:?}",
                        pending_stock.stock_no,
                        e
                    );
                }
                state.broadcast_to_admins(
                    WsEvent::StockFailed,
                    serde_json::json!({ "stock_no": pending_stock.stock_no }),
                );
            } else {
                tracing::error!(
                    "transient error for stock_no={}: {:?}",
                    pending_stock.stock_no,
                    err
                );
            }
            return;
        }
    };

    if let Err(err) = repo::upsert_stock_change(pool, &stock_info).await {
        tracing::error!(
            "failed to upsert stock_change stock_no={}: {:?}",
            stock_info.stock_no,
            err
        );
        return;
    }

    tracing::info!(
        "stock_change completed stock_no={} change={:?}",
        stock_info.stock_no,
        stock_info.change
    );
    state.broadcast_to_admins(
        WsEvent::StockCompleted,
        serde_json::json!({
            "stock_no": stock_info.stock_no,
            "stock_name": stock_info.stock_name,
            "start_date": stock_info.start_date,
            "end_date": stock_info.end_date,
            "change": stock_info.change,
        }),
    );
}
