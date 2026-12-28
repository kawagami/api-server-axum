use serde::Serialize;
use sqlx::FromRow;

/// 上傳預設 `unused`，被內容引用後轉 `active`；`unused` 會由排程清除。
#[derive(Serialize, sqlx::Type, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum ImageStatus {
    Active,
    Unused,
}

impl ImageStatus {
    /// `?status=` 的值；不認得回 None
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "active" => Some(Self::Active),
            "unused" => Some(Self::Unused),
            _ => None,
        }
    }
}

/// `images` 表的一列，同時是 `GET /admin/images` 分頁裡的一筆。
/// `width` / `height` / `blur_data_url` 為模糊預覽用。`blur_data_url` 在小圖編碼失敗時為 None。
/// `size_bytes` 是實際落地的檔案大小。寬高與 `size_bytes` 上傳一定寫入、舊列已回填，
/// 只有檔案已遺失、無從回填的舊圖是 NULL。
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ImageRecord {
    pub id: i32,
    pub storage_key: String,
    pub url: String,
    pub status: ImageStatus,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub blur_data_url: Option<String>,
    pub size_bytes: Option<i64>,
}

/// `GET /admin/images/summary`：圖片頁頂端的張數與容量。
///
/// 列表分頁後前端只有一頁資料，統計要由後端整張表算（同樣套擁有者過濾）。
/// `size_bytes` 為 NULL 的列（檔案遺失的舊圖）只算張數不算容量。
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ImageSummary {
    pub total: i64,
    pub total_bytes: i64,
    pub active: i64,
    pub unused: i64,
    pub unused_bytes: i64,
}

/// 單張圖的版位與模糊預覽，隨 `GET /blogs/{id}` 以 `images: { url → 此結構 }` 下發。
#[derive(Debug, Clone, Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ImagePlaceholder {
    pub width: i32,
    pub height: i32,
    pub blur_data_url: Option<String>,
}

/// `repositories::images::get_placeholders_by_urls` 的一列：URL + 該圖的版位資訊
#[derive(FromRow)]
pub struct UrlPlaceholder {
    pub url: String,
    #[sqlx(flatten)]
    pub placeholder: ImagePlaceholder,
}
