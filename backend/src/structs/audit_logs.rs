use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// 操作者身分。兩者的 id 空間不同（`users.id` vs `members.id`），
/// 不分開的話「admin 張三」與某個會員可能長得一樣。
#[derive(Serialize, sqlx::Type, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum AuditActorType {
    Admin,
    Member,
}

/// `admin_audit_logs` 表的一列，同時是 `GET /admin/audit_logs` 的回應型別。
#[derive(Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct AuditLog {
    pub id: i64,
    /// `admin` / `member` —— 兩種身分的 `actor` 語意不同，見 `AuditEntry`
    pub actor_type: AuditActorType,
    /// admin 是顯示名（`users.name`）；member 是 `member#{id}`。
    pub actor: String,
    pub method: String,
    pub path: String,
    pub query: Option<String>,
    pub status_code: i16,
    /// 對應 `logs.request_id`，可據此撈出該次請求的完整軌跡（舊資料為 NULL）
    pub request_id: Option<String>,
    pub created_at: DateTime<Utc>,
}

/// `GET /admin/audit_logs` 的篩選參數。
///
/// 放在 structs/ 而非 route 內是為了讓 repository 的 list 與 count 共用同一份
/// 篩選條件（`repositories/audit_logs.rs` 的 `AUDIT_FILTER`），不必把每個參數平鋪兩次
/// —— 兩邊 WHERE 一旦漂移，`total` 就會與實際筆數對不上（範本同 `structs/logs.rs`）。
#[derive(Deserialize, Default)]
pub struct AuditLogQuery {
    /// 完全比對 `actor`（admin 顯示名 / `member#{id}`）
    pub actor: Option<String>,
    pub method: Option<String>,
    /// 路徑模糊比對
    pub path: Option<String>,
    pub from: Option<DateTime<Utc>>,
    pub to: Option<DateTime<Utc>>,
    /// `admin` / `member`（不給 = 兩者都列）。member 的稽核是 2026-08-09 才開始記的，
    /// 在那之前的列一律是 admin。
    pub actor_type: Option<String>,
    /// 只列改動資料的操作：排除 GET / HEAD，以及後台自動打的 token 續期（不是使用者的操作）
    #[serde(default)]
    pub writes_only: bool,
}
