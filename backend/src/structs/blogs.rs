use super::images::ImagePlaceholder;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use std::collections::BTreeMap;
use uuid::Uuid;

/// `PUT /admin/blogs/:id` 的 body。
///
/// **不收標題** —— 由後端從 `markdown` 解析（`services::blogs::extract_title`）。
/// 讓 client 送等於讓呼叫端決定文章標題。
#[derive(Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, optional_fields = nullable))]
pub struct PutBlog {
    /// 原文
    pub markdown: String,
    /// 標籤的名稱（任一語系）或代號，沒有的會自動建立（`services::blog_tags::resolve_or_create_in_tx`）
    pub tags: Vec<String>,
    /// 原文的語系，**建立時決定、之後不能改**。省略 = 沿用既有文章的；新文章是 zh-TW
    #[serde(default)]
    pub locale: Option<ContentLocale>,
    /// 原文以外各語系的翻譯。**沒列到的語系不動**（後台編輯器只送原文，不能因此洗掉翻譯）；
    /// 值給 `null` = 刪掉該語系的翻譯。
    #[serde(default)]
    #[cfg_attr(test, ts(as = "Option<BTreeMap<ContentLocale, Option<String>>>", optional = nullable))]
    pub translations: BTreeMap<ContentLocale, Option<String>>,
    /// 是否隱藏。省略 = 維持原狀（後台編輯器不送，存檔不會把隱藏的文章變公開）；新文章預設公開
    #[serde(default)]
    pub hidden: Option<bool>,
}

/// `PUT /admin/blogs/{id}/visibility` 的 body
#[derive(Deserialize)]
pub struct BlogVisibility {
    pub hidden: bool,
}

/// 可以告訴所有訪客的文章（WS `blog_created` 的內容）。隱藏的文章不會有這個值
pub struct BlogAnnouncement {
    pub id: Uuid,
    pub title: String,
}

/// 文章內容的語系（`blog_contents.locale` / `blogs.original_locale`）= 前端 `i18n/routing.ts` 的 locales。
/// 封閉列舉：打錯的語系在反序列化就擋掉，不會存進一份永遠沒人讀得到的內容。
#[derive(
    Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord, sqlx::Type,
)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[sqlx(type_name = "text")]
pub enum ContentLocale {
    #[serde(rename = "zh-TW")]
    #[sqlx(rename = "zh-TW")]
    ZhTw,
    #[serde(rename = "en")]
    #[sqlx(rename = "en")]
    En,
    #[serde(rename = "ja")]
    #[sqlx(rename = "ja")]
    Ja,
}

/// `GET /blogs/{id}` 的 query。沒有該語系的翻譯（含未知語系）就回原文，不是錯誤。
#[derive(Deserialize)]
pub struct BlogLocaleQuery {
    pub locale: Option<String>,
}

/// blogs 公開列表的過濾條件（分頁走共用 `PageQuery`）。tag / author 可各自獨立或並用。
#[derive(Deserialize)]
pub struct BlogFilter {
    /// 標籤代號（`tags.slug`）
    pub tag: Option<String>,
    /// 作者頁用：只列此 admin（users.name）的文章
    pub author: Option<String>,
    /// 關鍵字：對 markdown 內容 ILIKE 模糊比對（含標題，因標題也在 markdown 內）
    pub q: Option<String>,
    /// 排序：`oldest` = 建立時間舊→新；其餘（含省略）= 新→舊
    pub sort: Option<String>,
    /// 標題／摘要／封面用哪個語系的翻譯；沒有翻譯的文章回原文。不影響篩選
    pub locale: Option<String>,
}

/// 公開列表查詢的條件，`BlogFilter` 正規化後的樣子（空白關鍵字 → None、排序收斂成 bool）
pub struct PublicListQuery<'a> {
    pub tag: Option<&'a str>,
    pub author: Option<&'a str>,
    pub q: Option<&'a str>,
    pub ascending: bool,
    pub locale: Option<&'a str>,
}

/// 後台列表的過濾條件（分頁走共用 `PageQuery`）。
///
/// 刻意不重用公開的 `BlogFilter`：後台**沒有 `author`** —— 擁有者由 session 決定
/// （`auth_user.owner_filter()`），若也收 query 參數，一般 admin 帶 `?author=別人`
/// 就能列出不屬於自己的文章。
#[derive(Deserialize)]
pub struct AdminBlogFilter {
    /// 標籤代號（`tags.slug`）
    pub tag: Option<String>,
    /// 關鍵字：對 markdown 內容 ILIKE 模糊比對（含標題，因標題也在 markdown 內）
    pub q: Option<String>,
    /// 排序，見 `AdminBlogSort::from_query`
    pub sort: Option<String>,
}

/// 後台列表排序。
///
/// `ORDER BY` 不能 bind、只能字串內插，所以不讓 query 字串一路走到 SQL：
/// 在這裡收斂成列舉（未知值一律 fallback `Newest`），repository 只吃列舉。
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AdminBlogSort {
    Newest,
    Oldest,
    /// 後台最常問的問題是「哪篇最近改過」，公開列表沒有這個排序
    RecentlyUpdated,
}

impl AdminBlogSort {
    pub fn from_query(sort: Option<&str>) -> Self {
        match sort {
            Some("oldest") => Self::Oldest,
            Some("updated") => Self::RecentlyUpdated,
            _ => Self::Newest,
        }
    }

    /// 直接內插進 SQL 的片段 —— 只有這裡產生，且來源是封閉列舉
    pub fn order_by(self) -> &'static str {
        match self {
            Self::Newest => "created_at DESC",
            Self::Oldest => "created_at ASC",
            Self::RecentlyUpdated => "updated_at DESC",
        }
    }
}

/// 後台列表的一列。
///
/// **刻意不含 `markdown`** —— 清單只顯示標題、tags 與時間，但 `DbBlog` 帶全文，
/// 一頁 50 篇就等於把那 50 篇的完整內容塞進 SSR payload（1 核 1G 的 VPS 上很有感）。
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct AdminBlogListItem {
    pub id: Uuid,
    /// 文章標題，見 `services::blogs::extract_title`
    pub title: Option<String>,
    /// 標籤代號，名稱查 `GET /blogs/tags`
    pub tags: Vec<String>,
    pub hidden: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// 公開列表的一列（`GET /blogs`）。
///
/// **不含 `markdown`，改帶 `excerpt`** —— 列表卡片只需要一段摘要，送全文的話一頁 10 篇
/// （sitemap 200 篇）的全文都會進 SSR payload。
/// 摘要規則見 `services::blogs::make_excerpt`。單篇內文走 `BlogDetail`（全文 + 圖片版位）。
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct PublicBlogListItem {
    pub id: Uuid,
    /// 文章標題，見 `services::blogs::extract_title`
    pub title: Option<String>,
    /// 標籤代號，名稱查 `GET /blogs/tags`
    pub tags: Vec<String>,
    /// 純文字，不含標題行與整行連結，上限 120 字；只有圖片的相簿文是空字串
    pub excerpt: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub author_name: Option<String>,
    /// 內文圖片數（含外部圖）。摘要為空的相簿文，前端改顯示「N 張照片」
    pub image_count: i32,
    /// 列表卡片縮圖：內文第一張圖，**且是站內上傳**（`images` 表查得到版位）才有；
    /// 外部圖或沒有圖就是 null。只給站內圖是刻意的：前端用 next/image，網域白名單只有站內媒體網域
    pub cover: Option<BlogCover>,
    /// 這篇有哪些語系的版本（原文在最前），sitemap 的 hreflang 用
    pub locales: Vec<ContentLocale>,
}

/// 列表卡片縮圖（`PublicBlogListItem.cover`）：URL + 寬高 + 模糊預覽
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BlogCover {
    pub url: String,
    #[serde(flatten)]
    pub placeholder: ImagePlaceholder,
}

#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DbBlog {
    pub id: Uuid,
    pub markdown: String,
    /// 文章標題，見 `services::blogs::extract_title`
    pub title: Option<String>,
    /// 標籤代號，名稱查 `GET /blogs/tags`
    pub tags: Vec<String>,
    /// 公開端點查不到隱藏的文章，所以那邊一定是 false
    pub hidden: bool,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    /// 作者（admin）顯示名；公開列表/內文會 JOIN users 帶出，其餘查詢預設 None
    #[sqlx(default)]
    pub author_name: Option<String>,
    /// 回應內容實際的語系：要求的語系沒有翻譯時是原文的語系
    pub locale: ContentLocale,
    /// 這篇有哪些語系的版本（原文在最前）
    pub locales: Vec<ContentLocale>,
}

/// 公開列表的一列（DB 形狀）。摘要與封面是存檔時算好的欄位，**不含 markdown** ——
/// 列表一頁 10 篇的全文沒有任何用途，只是白白從 PG 搬過來。
#[derive(FromRow)]
pub struct PublicBlogRow {
    pub id: Uuid,
    pub title: Option<String>,
    pub tags: Vec<String>,
    /// None = 尚未回填（啟動時的 `backfill_summaries` 還沒跑到這篇），對外當空字串
    pub excerpt: Option<String>,
    /// 內文第一張圖的 URL；None = 沒有圖
    pub cover_url: Option<String>,
    pub image_count: i32,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub author_name: Option<String>,
    pub locales: Vec<ContentLocale>,
}

/// 公開列表用的衍生值，存檔時從 markdown 算好寫進 `blog_contents`（`services::blogs::list_summary` 是唯一算法）
pub struct ListSummary {
    pub excerpt: String,
    /// 內文第一張圖的 URL；None = 沒有圖
    pub cover_url: Option<String>,
    /// 內文圖片數（`![](…)` 個數，含外部圖）
    pub image_count: i32,
}

/// `GET /blogs/{id}` 的回應：文章本體（攤平）+ 內文站內圖片的版位與模糊預覽 + 前後篇。
/// `images` 的 key 是 markdown 裡的圖片 URL；外部圖不在其中，前端要能退回預設。
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BlogDetail {
    #[serde(flatten)]
    pub blog: DbBlog,
    pub images: BTreeMap<String, ImagePlaceholder>,
    /// 前一篇（較舊）；這篇是最舊的就是 null
    pub prev: Option<BlogNeighbor>,
    /// 下一篇（較新）；這篇是最新的就是 null
    pub next: Option<BlogNeighbor>,
}

/// 文章底部前後篇導覽的一筆：id + 標題（見 `services::blogs::extract_title`）
#[derive(Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BlogNeighbor {
    pub id: Uuid,
    pub title: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn put_blog_translations_are_optional_and_locale_checked() {
        let parse = |s: &str| serde_json::from_str::<PutBlog>(s);
        // 後台編輯器不送 translations
        let blog = parse(r##"{"markdown":"# a","tags":[]}"##).unwrap();
        assert!(blog.translations.is_empty());
        // 也不送 hidden：None = 維持原狀，存檔不會把隱藏的文章變公開
        assert_eq!(blog.hidden, None);

        let blog = parse(r##"{"markdown":"# a","tags":[],"translations":{"en":"# b","ja":null}}"##)
            .unwrap();
        assert_eq!(
            blog.translations.get(&ContentLocale::En),
            Some(&Some("# b".to_string()))
        );
        assert_eq!(blog.translations.get(&ContentLocale::Ja), Some(&None));

        assert_eq!(blog.locale, None);

        let blog = parse(r##"{"markdown":"# a","tags":[],"locale":"en"}"##).unwrap();
        assert_eq!(blog.locale, Some(ContentLocale::En));

        // 未知語系不收
        assert!(parse(r##"{"markdown":"a","tags":[],"translations":{"fr":"b"}}"##).is_err());
        assert!(parse(r##"{"markdown":"a","tags":[],"locale":"zh-CN"}"##).is_err());
    }

    #[test]
    fn sort_query_falls_back_to_newest() {
        assert_eq!(AdminBlogSort::from_query(None), AdminBlogSort::Newest);
        assert_eq!(AdminBlogSort::from_query(Some("")), AdminBlogSort::Newest);
        assert_eq!(
            AdminBlogSort::from_query(Some("created_at; DROP TABLE blogs")),
            AdminBlogSort::Newest
        );
    }

    #[test]
    fn sort_query_maps_known_values() {
        assert_eq!(
            AdminBlogSort::from_query(Some("oldest")),
            AdminBlogSort::Oldest
        );
        assert_eq!(
            AdminBlogSort::from_query(Some("updated")),
            AdminBlogSort::RecentlyUpdated
        );
    }
}
