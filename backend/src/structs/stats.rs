use chrono::NaiveDate;
use serde::{Deserialize, Serialize};

/// 某一天的不重複到訪數。DB（`daily_visitor_stats`）與即時 Redis HLL 共用同一個形狀。
#[derive(Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct DailyVisitorStat {
    pub date: NaiveDate,
    pub unique_visitors: i64,
}

/// `GET /admin/stats/overview`：後台儀表板的各項數量。
///
/// 每欄各自要權限（與功能開關），呼叫者沒有的欄位**整欄省略**（不是 0），前端只畫有回的卡片。
/// 口徑比照各自的列表頁：`blogs` 與後台文章頁相同（一般管理員只算自己的、含隱藏），其餘全站。
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct AdminOverview {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub blogs: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub blog_comments: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub messages: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub members: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub connections: Option<usize>,
}

/// `GET /admin/stats/visitors` 的查詢參數
#[derive(Deserialize)]
pub struct VisitorsQuery {
    /// 歷史回看天數，預設 30，上限 365
    pub days: Option<i64>,
}

/// `GET /admin/stats/visitors` 的回應
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct VisitorsStats {
    /// 今日（台北）即時不重複到訪，直接讀 Redis HLL
    pub today: DailyVisitorStat,
    /// 近 days 天合併去重（跨日不重複），讀 Redis HLL
    pub last_n_days_unique: i64,
    /// 已落地的歷史每日數字，新到舊
    pub history: Vec<DailyVisitorStat>,
}
