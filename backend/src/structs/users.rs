use super::roles::Role;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// 後台管理員。`name` 是登入識別，`email` 選填
#[derive(Serialize, Deserialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct User {
    pub id: i64,
    pub name: String,
    pub email: Option<String>,
}

/// `GET /admin/users` 的一筆：`roles` 只在呼叫者有 `role:read` 時帶（沒有就整欄省略）。
///
/// 角色一起回，是為了讓管理員頁不必逐人再打一次查角色 —— 那是 N+1，而且 admin 的 GET
/// 每支都進稽核，開一次頁面會寫 N+2 筆。
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct UserListItem {
    #[serde(flatten)]
    pub user: User,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub roles: Option<Vec<Role>>,
}

#[derive(Deserialize)]
pub struct NewUser {
    pub name: String,
    /// 選填聯絡信箱（登入識別改用 name，email 不再必填）
    #[serde(default)]
    pub email: Option<String>,
    pub password: String,
    /// 建立時要指派的角色 id；省略或空陣列時走 app_settings `new_user_default_roles`
    #[serde(default)]
    pub role_ids: Vec<i32>,
}
