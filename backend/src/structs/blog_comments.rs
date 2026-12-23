use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

/// 一則 blog 留言(讀取視圖;member_id 有值時 author_name/avatar_url 取自 members 表)。
/// `is_member` 讓前端可標示會員身分;`author_name` 為顯示名(訪客可能為 None,前端 fallback「訪客」)。
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BlogComment {
    pub id: i64,
    pub blog_id: Uuid,
    pub content: String,
    pub created_at: DateTime<Utc>,
    pub is_member: bool,
    pub author_name: Option<String>,
    pub avatar_url: Option<String>,
}

/// 後台全站留言列表的一列：多帶所屬文章標題（原文的標題，與後台文章清單同一個來源），
/// 清單上才看得出是哪篇文章底下的留言；文章已無標題時為 None，前端 fallback 顯示文章 id。
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct AdminBlogComment {
    #[serde(flatten)]
    #[sqlx(flatten)]
    pub comment: BlogComment,
    pub blog_title: Option<String>,
}

/// 公開端提交的留言;content 必填,name 為訪客自填顯示名(選填,會員留言忽略此欄)。
/// 實際驗證/正規化在 service 層。
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, optional_fields = nullable))]
pub struct NewComment {
    pub content: String,
    pub name: Option<String>,
}
