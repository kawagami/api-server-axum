use super::blogs::ContentLocale;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::collections::BTreeMap;

/// 標籤各語系的名稱。zh-TW 一定有，其餘語系沒有就由顯示端退回 zh-TW
pub type TagLabels = BTreeMap<ContentLocale, String>;

/// `GET /blogs/tags` 的一列，也是 `POST` / `PUT /admin/blogs/tags` 的 body。
///
/// 文章回應裡的 `tags` 只有 slug，名稱一律由這支給 —— 一個標籤的翻譯只有一份來源。
#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BlogTag {
    /// 網址 `?tag=` 用的代號
    pub slug: String,
    #[cfg_attr(test, ts(type = "Partial<Record<string, string>>"))]
    pub labels: TagLabels,
}

/// `tag_labels` 一列（帶 slug），service 端再依 slug 併成 `BlogTag`
#[derive(FromRow)]
pub struct TagLabelRow {
    pub slug: String,
    pub locale: ContentLocale,
    pub label: String,
}

/// `GET /blogs/tags/counts` 的過濾條件：作者頁側欄只算該作者的標籤
/// （不給作者 = 全站）。
#[derive(Debug, Deserialize)]
pub struct TagCountFilter {
    pub author: Option<String>,
}

/// 標籤（slug）與其文章數（公開列表側欄用）
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TagCount {
    pub tag: String,
    pub count: i64,
}

/// `GET /blogs/tags/counts` 的回應。
///
/// `total` 是範圍內（全站或該作者）的**文章**總數，不是各標籤篇數加總 ——
/// 一篇多個標籤會重複算、沒標籤的文章不會算到，側欄的「全部」要的是這個數。
/// `tags` 依篇數多到少、同篇數依代號排（側欄直接照順序顯示）；沒有文章的標籤不列。
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TagCounts {
    pub total: i64,
    pub tags: Vec<TagCount>,
}

/// `POST /admin/blogs/tags/{slug}/merge` 的 body
#[derive(Deserialize)]
pub struct MergeTagRequest {
    /// 併入的目標標籤（slug）
    pub into: String,
}

/// 標籤合併 / 刪除的結果：回受影響文章數
#[derive(Serialize)]
pub struct TagMutationResponse {
    pub affected: u64,
}
