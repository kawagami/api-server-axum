use crate::{
    errors::AppError,
    repositories::gov_tenders as repo,
    services::email,
    state::{AppState, Settings},
    structs::gov_tenders::{GovTender, GovTenderListQuery, NewGovTender},
    structs::pagination::Paginated,
    utils::reqwest::{send_checked, upstream_error},
};
use chrono::NaiveDate;
use reqwest::Client;
use serde::Deserialize;
use sqlx::{Pool, Postgres};

/// g0v 政府電子採購網 API（ronnywang 維護，舊網址 pcc.g0v.ronny.tw 已轉址至此）
const SEARCH_URL: &str = "https://pcc-api.openfun.app/api/searchbytitle";
/// 通知信最多列出的標案筆數
const EMAIL_MAX_ITEMS: usize = 50;

pub async fn list(
    pool: &Pool<Postgres>,
    query: &GovTenderListQuery,
    limit: i64,
    offset: i64,
) -> Result<Paginated<GovTender>, AppError> {
    // count 與 list 併發跑：序列 await 是白吃一倍延遲（範本同 services/logs.rs）
    let (data, total) = tokio::try_join!(
        repo::list(pool, query, limit, offset),
        repo::count(pool, query),
    )?;
    Ok(Paginated::new(data, total))
}

/// 所有出現過的標案類型（供前端下拉選單）
pub async fn types(pool: &Pool<Postgres>) -> Result<Vec<String>, AppError> {
    repo::distinct_types(pool).await
}

/// 依追蹤關鍵字抓標案公告 → 寫入新公告 → 寄新標案 email 通知（每日排程；重試由 job 負責）
pub async fn sync_and_notify(state: &AppState) -> Result<(), AppError> {
    let pool = state.get_pool();
    let client = state.get_http_client();
    let settings = state.get_settings();

    let keywords: Vec<String> = settings
        .get("gov_tender_keywords")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    if keywords.is_empty() {
        return Ok(());
    }

    // 首次執行只建既有公告存量，不把歷史公告當新標案通知
    let seeded = repo::has_any(pool).await?;

    // 先全部抓完再寫：一個關鍵字失敗時其餘照常入庫與通知，最後才回錯讓 job 重試
    let mut fetched = Vec::new();
    let mut failure = None;
    for kw in &keywords {
        match fetch_by_keyword(client, kw).await {
            Ok(tenders) => fetched.extend(tenders),
            Err(e) => {
                tracing::warn!("gov tenders 關鍵字「{kw}」抓取失敗: {e:?}");
                failure = Some(e);
            }
        }
    }
    // 建存量必須一次到位：只寫進一部分的話，下次執行會把其餘的歷史公告當新標案寄出
    if !seeded {
        if let Some(e) = failure {
            return Err(e);
        }
    }

    let mut inserted = 0;
    for t in &fetched {
        if repo::insert_ignore(pool, t).await?.is_some() {
            inserted += 1;
        }
    }
    tracing::info!("gov tenders fetched, {} new", inserted);

    notify_pending(pool, &settings, seeded).await?;
    failure.map_or(Ok(()), Err)
}

/// 寄出尚未通知的公告；`seeded = false`（首次建存量）只標記、不寄。
async fn notify_pending(
    pool: &Pool<Postgres>,
    settings: &Settings,
    seeded: bool,
) -> Result<(), AppError> {
    let pending = repo::unnotified(pool).await?;
    if pending.is_empty() {
        return Ok(());
    }
    let ids: Vec<i64> = pending.iter().map(|r| r.id).collect();

    if !seeded {
        return repo::mark_notified(pool, &ids).await;
    }

    let smtp_ready = settings.get("smtp_username").is_some_and(|s| !s.is_empty())
        && settings.get("smtp_password").is_some_and(|s| !s.is_empty());
    if !smtp_ready {
        // 不標 notified，待 SMTP 設定後下輪補寄
        tracing::info!(
            "smtp not configured, skip {} gov tender notifications",
            pending.len()
        );
        return Ok(());
    }

    let (subject, body) = compose_email(&pending);
    if email::send_notification(settings, &subject, body)
        .await
        .is_err()
    {
        // 寄失敗**不標** notified —— 標了就永遠不會再寄，那幾筆公告等於永久遺失。
        // 留在未通知，下一輪（每日 UTC 23:00）自然補寄，與「SMTP 未設定」同一種處置。
        tracing::warn!(
            "gov tender 通知寄送失敗，{} 筆維持未通知待下輪補寄",
            pending.len()
        );
        return Ok(());
    }
    repo::mark_notified(pool, &ids).await
}

/// 以關鍵字搜尋標案公告（第 1 頁 100 筆，依公告日新到舊，足以涵蓋每日增量）
async fn fetch_by_keyword(client: &Client, keyword: &str) -> Result<Vec<NewGovTender>, AppError> {
    let request = client
        .get(SEARCH_URL)
        .query(&[("query", keyword), ("page", "1")]);
    let text = send_checked(request).await?.text().await?;
    parse_records(&text, keyword)
}

#[derive(Deserialize)]
struct ApiResponse {
    records: Vec<serde_json::Value>,
}

#[derive(Deserialize)]
struct ApiRecord {
    date: u32,
    filename: String,
    brief: ApiBrief,
    job_number: String,
    unit_id: String,
    unit_name: String,
}

#[derive(Deserialize)]
struct ApiBrief {
    #[serde(rename = "type")]
    kind: String,
    title: String,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    companies: ApiCompanies,
}

#[derive(Deserialize, Default)]
struct ApiCompanies {
    #[serde(default)]
    names: Vec<String>,
}

/// 解析搜尋 API 回應；單筆欄位缺漏只跳過該筆，不影響整批
fn parse_records(text: &str, keyword: &str) -> Result<Vec<NewGovTender>, AppError> {
    // 不用 `utils::reqwest::read_json`：要在訊息裡帶 keyword。
    // 也不用 `?` 轉成 SystemError::Json：那個 Display 只有「JSON 處理錯誤」，serde 的具體原因
    // （missing field / expected value）和回應內容都會在 job log 裡消失。
    let resp: ApiResponse = serde_json::from_str(text).map_err(|e| {
        upstream_error(
            format!("採購網 API 回應解析失敗（keyword={keyword}）: {e}"),
            text,
        )
    })?;
    let tenders = resp
        .records
        .into_iter()
        .filter_map(|v| serde_json::from_value::<ApiRecord>(v).ok())
        .filter_map(|r| {
            let date = parse_date(r.date)?;
            Some(NewGovTender {
                detail_url: detail_url(r.date, &r.filename),
                filename: r.filename,
                date,
                tender_type: r.brief.kind,
                title: r.brief.title,
                category: r.brief.category,
                unit_id: r.unit_id,
                unit_name: r.unit_name,
                job_number: r.job_number,
                companies: r.brief.companies.names,
                keyword: keyword.to_string(),
            })
        })
        .collect();
    Ok(tenders)
}

/// API 的日期是 20260703 這種整數
fn parse_date(v: u32) -> Option<NaiveDate> {
    NaiveDate::from_ymd_opt((v / 10000) as i32, v / 100 % 100, v % 100)
}

/// 官方公告頁連結（web.pcc.gov.tw 依公告日 + 檔名轉導）
fn detail_url(date: u32, filename: &str) -> String {
    format!(
        "https://web.pcc.gov.tw/prkms/tender/common/noticeDate/redirectPublic?ds={date}&fn={filename}.xml"
    )
}

fn compose_email(rows: &[GovTender]) -> (String, String) {
    let subject = format!("政府採購網有 {} 筆新標案公告", rows.len());

    let mut body = format!("追蹤關鍵字命中 {} 筆新標案公告：\n\n", rows.len());
    for r in rows.iter().take(EMAIL_MAX_ITEMS) {
        body.push_str(&format!(
            "・{}［{}］{} — {}\n　{}\n",
            r.date.format("%Y-%m-%d"),
            r.tender_type,
            r.title,
            r.unit_name,
            r.detail_url
        ));
    }
    if rows.len() > EMAIL_MAX_ITEMS {
        body.push_str(&format!(
            "\n…其餘 {} 筆請至後台標案頁查看。\n",
            rows.len() - EMAIL_MAX_ITEMS
        ));
    }
    (subject, body)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"{
        "query": "\"網站\"", "page": 1, "total_records": 2, "total_pages": 1,
        "records": [
            {
                "date": 20260703, "filename": "TIQ-4-71060709",
                "brief": {
                    "type": "公開取得報價單或企劃書公告",
                    "title": "網站設計建置暨維護作業案",
                    "category": "勞務類842-軟體執行服務",
                    "companies": {"ids": ["24746612"], "names": ["良知股份有限公司"]}
                },
                "job_number": "1150723", "unit_id": "3.97.9.12", "unit_name": "高雄市鳳山區忠孝國民小學"
            },
            {
                "date": 20260701, "filename": "NAI-1-71218651",
                "brief": {
                    "type": "無法決標公告",
                    "title": "115年「網站弱掃軟體授權續約更新」採購案",
                    "companies": {"ids": [], "names": []}
                },
                "job_number": "115D26", "unit_id": "3.87.14", "unit_name": "臺中市政府衛生局"
            },
            { "date": 20269999, "filename": "BAD-DATE", "brief": {"type": "x", "title": "x"}, "job_number": "1", "unit_id": "1", "unit_name": "x" },
            { "date": 20260101 }
        ]
    }"#;

    #[test]
    fn parse_records_skips_bad_rows() {
        let rows = parse_records(SAMPLE, "網站").unwrap();
        assert_eq!(rows.len(), 2);

        let first = &rows[0];
        assert_eq!(first.filename, "TIQ-4-71060709");
        assert_eq!(first.date, NaiveDate::from_ymd_opt(2026, 7, 3).unwrap());
        assert_eq!(first.tender_type, "公開取得報價單或企劃書公告");
        assert_eq!(first.category.as_deref(), Some("勞務類842-軟體執行服務"));
        assert_eq!(first.companies, vec!["良知股份有限公司"]);
        assert_eq!(first.keyword, "網站");
        assert_eq!(
            first.detail_url,
            "https://web.pcc.gov.tw/prkms/tender/common/noticeDate/redirectPublic?ds=20260703&fn=TIQ-4-71060709.xml"
        );

        // 無 category 的公告仍收，category 為 None
        assert_eq!(rows[1].category, None);
        assert!(rows[1].companies.is_empty());
    }

    #[test]
    fn parse_records_rejects_non_json() {
        let err = parse_records("<html>\n  oops\n</html>", "網站")
            .err()
            .unwrap();
        assert!(matches!(err, AppError::UpstreamError(_)));
        // job log（`{:?}`）要帶 serde 原因與回應開頭，才看得出對方回了什麼
        let msg = format!("{err:?}");
        assert!(msg.contains("expected value"), "{msg}");
        assert!(msg.contains("body: <html> oops </html>"), "{msg}");
        assert!(msg.contains("keyword=網站"), "{msg}");
    }

    #[test]
    fn parse_records_reports_missing_records_field() {
        let msg = parse_records(r#"{"error":"maintenance"}"#, "網站")
            .err()
            .unwrap()
            .to_string();
        assert!(msg.contains("missing field `records`"), "{msg}");
    }

    #[test]
    fn parse_date_valid_and_invalid() {
        assert_eq!(parse_date(20260703), NaiveDate::from_ymd_opt(2026, 7, 3));
        assert_eq!(parse_date(20261301), None);
    }
}
