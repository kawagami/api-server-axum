use crate::{
    errors::{AppError, RequestError},
    repositories::{blog_tags as tags_repo, blogs as blogs_repo, images as images_repo},
    services::blog_tags,
    structs::auth::AuthenticatedUser,
    structs::blogs::{
        AdminBlogFilter, AdminBlogListItem, AdminBlogSort, BlogAnnouncement, BlogCover, BlogDetail,
        BlogFilter, ContentLocale, ListSummary, PublicBlogListItem, PublicListQuery, PutBlog,
    },
    structs::images::ImagePlaceholder,
    structs::pagination::{PageQuery, Paginated},
};
use regex::Regex;
use sqlx::{Pool, Postgres};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::OnceLock;
use uuid::Uuid;

static MD_IMAGE_RE: OnceLock<Regex> = OnceLock::new();

/// 抓出 markdown 內文所有圖片 URL（`![](url)`），不篩來源。
/// 是否為站內上傳圖交給下游 `images` table 的 `url = ANY($1)` 精確比對決定：
/// 外部圖（如 https://example.com/x.png）比不中任何 row、無害。
/// 刻意不以 host/path 字串（如 `/uploads/`）判斷，公開 URL 網域才能與儲存後端解耦
/// （media.kawa.homes / 未來 R2 / 商家 instance 皆適用）。
fn extract_image_urls(markdown: &str) -> Vec<String> {
    md_image_re()
        .captures_iter(markdown)
        .map(|cap| cap[1].to_string())
        .collect()
}

/// 內文第一張圖的 URL（列表縮圖用）。規則同 `extract_image_urls`，只取第一個
fn first_image_url(markdown: &str) -> Option<String> {
    md_image_re()
        .captures(markdown)
        .map(|cap| cap[1].to_string())
}

/// markdown 圖片語法 `![alt](url)`，capture 1 = url。
///
/// 後面的標題（`![alt](url "標題")`）與 `<url>` 的角括號都不能進 capture：多抓一個字就比不中
/// `images.url`，圖會停在 `unused`，在後台顯示成沒人用（清理前會再查一次內容，不會因此被刪）。
fn md_image_re() -> &'static Regex {
    MD_IMAGE_RE.get_or_init(|| {
        Regex::new(r"!\[[^\]]*\]\(\s*<?([^)\s>]+)[^)]*\)").expect("static regex is always valid")
    })
}

static MD_FENCE_RE: OnceLock<Regex> = OnceLock::new();
static MD_HEADING_RE: OnceLock<Regex> = OnceLock::new();
static MD_HEADING_TRAILER_RE: OnceLock<Regex> = OnceLock::new();
static PLAIN_TEXT_RES: OnceLock<[(Regex, &'static str); 8]> = OnceLock::new();

/// fenced code block（含前後的 ```）
fn md_fence_re() -> &'static Regex {
    MD_FENCE_RE.get_or_init(|| Regex::new(r"(?s)```.*?```").expect("static regex is always valid"))
}

/// 列表卡片摘要的長度上限（**字元數**）
const EXCERPT_MAX_CHARS: usize = 120;

/// markdown 粗略轉純文字：移除 code block、圖片、註腳、連結網址、行首標題/引用/清單符號、
/// 粗斜體標記、表格分隔線，連續空白壓成一個。不追求完美渲染，只求卡片上可讀。
///
/// 規則順序有意義：code block 要先剝，否則裡面的 `#` / `*` 會被後面幾條誤處理。
fn markdown_to_plain_text(markdown: &str) -> String {
    let rules = PLAIN_TEXT_RES.get_or_init(|| {
        let re = |p: &str| Regex::new(p).expect("static regex is always valid");
        [
            (re(r"```[\s\S]*?```"), " "),
            (re(r"!\[[^\]]*\]\([^)]*\)"), " "),
            (re(r"(?m)^\[\^[^\]\s]+\]:.*$|\[\^[^\]\s]+\]"), ""),
            (re(r"\[([^\]]*)\]\([^)]*\)"), "$1"),
            (re(r"(?m)^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+"), ""),
            (re(r"[*_`~]+"), ""),
            (re(r"(?m)^\s*\|?[\s:|-]+\|?\s*$"), " "),
            (re(r"\s+"), " "),
        ]
    });
    let mut text = markdown.to_string();
    for (re, rep) in rules {
        text = re.replace_all(&text, *rep).into_owned();
    }
    text.trim().to_string()
}

static EXCERPT_SKIP_LINE_RE: OnceLock<Regex> = OnceLock::new();

/// 摘要不收的行：標題行（`## 起因` 進了摘要讀起來像句子被截斷），以及整行只有一個連結的行
/// （相簿文開頭的 `* [google map](…)`）—— 不跳過的話整批食記摘要一模一樣、毫無資訊量。
fn excerpt_skip_line_re() -> &'static Regex {
    EXCERPT_SKIP_LINE_RE.get_or_init(|| {
        Regex::new(r"(?m)^(?:\s{0,3}#{1,6}[ \t].*|\s*(?:[-*+]|\d+\.)?\s*\[[^\]]*\]\([^)]*\)\s*)$")
            .expect("static regex is always valid")
    })
}

/// 列表卡片摘要：剝掉標題行與整行連結（見 `excerpt_skip_line_re`）後純文字化，
/// 超過 `EXCERPT_MAX_CHARS` 截斷並補「…」。以字元計，中文不會被切在半個字上。
/// 只有圖片的相簿文會得到空字串 —— 前端改顯示照片張數（`image_count`）。
///
/// 不另收 `title` 去剝開頭的標題字：標題行已整行不收，再剝會誤傷剛好以標題字開頭的第一句。
pub fn make_excerpt(markdown: &str) -> String {
    // code block 要先剝：裡面的 `# 註解` 不是標題，不能讓下面那條把它當標題刪掉後留下殘缺的程式碼
    let without_code = md_fence_re().replace_all(markdown, " ");
    let body = excerpt_skip_line_re().replace_all(&without_code, "");
    let text = markdown_to_plain_text(&body);
    if text.chars().count() <= EXCERPT_MAX_CHARS {
        return text;
    }
    let cut: String = text.chars().take(EXCERPT_MAX_CHARS).collect();
    format!("{}…", cut.trim_end())
}

/// 公開列表用的衍生值：存檔與回填共用這一支，兩邊算法不會分岔。
fn list_summary(markdown: &str) -> ListSummary {
    ListSummary {
        excerpt: make_excerpt(markdown),
        cover_url: first_image_url(markdown),
        image_count: i32::try_from(md_image_re().find_iter(markdown).count()).unwrap_or(i32::MAX),
    }
}

/// 回填尚未算過摘要的文章（`excerpt IS NULL`）。啟動時跑一次（`routes.rs`），
/// 改摘要演算法時寫一支 migration 把 `blog_contents.excerpt` 設回 NULL，下次啟動就會整批重算。
///
/// best-effort：失敗只記 WARN —— 沒回填的文章在列表上只是摘要空白，下次啟動再補。
pub async fn backfill_summaries(pool: &Pool<Postgres>) {
    let rows = match blogs_repo::list_missing_summary(pool).await {
        Ok(rows) => rows,
        Err(e) => {
            tracing::warn!("blog 摘要回填：讀取失敗 {e:?}");
            return;
        }
    };
    if rows.is_empty() {
        return;
    }
    let total = rows.len();
    let mut failed = 0usize;
    for (id, locale, markdown) in rows {
        let summary = list_summary(&markdown);
        if let Err(e) = blogs_repo::set_summary_if_missing(pool, id, locale, &summary).await {
            failed += 1;
            tracing::warn!("blog 摘要回填失敗 id={id}: {e:?}");
        }
    }
    tracing::info!("blog 摘要回填完成：{} 篇（失敗 {failed}）", total);
}

/// 文章標題：markdown 的第一個標題（不限層級），沒有標題就是 None。
///
/// 由後端產生、不收 client 送的：後端手上就有完整 markdown，信任 client 算的衍生資料
/// 等於讓它能送不匹配的標題，跟內文對不上（標題會進列表卡片、WS 廣播與 SEO title）。
///
/// 規則對齊前端顯示端的 `libs/blog-markdown.ts::extractHeadings`（後台預覽判斷文章標題用）：
/// 先剝掉 fenced code block（否則程式碼裡的 `# 註解` 會被當標題），
/// 再去掉行尾的 closing `#`。
pub fn extract_title(markdown: &str) -> Option<String> {
    let fence = md_fence_re();
    let heading = MD_HEADING_RE.get_or_init(|| {
        Regex::new(r"(?m)^#{1,6}[ \t]+(.+)$").expect("static regex is always valid")
    });
    let trailer = MD_HEADING_TRAILER_RE
        .get_or_init(|| Regex::new(r"\s+#*\s*$").expect("static regex is always valid"));

    let without_code = fence.replace_all(markdown, "");
    heading
        .captures_iter(&without_code)
        .map(|cap| trailer.replace(cap[1].trim_end(), "").trim().to_string())
        .find(|text| !text.is_empty())
}

/// 搜尋關鍵字的長度上限（**字元數**，不是 bytes —— 中文一字 3 bytes，用 len() 會誤殺）。
///
/// ⚠️ **這個上限不是效能防線,別把它當成防線。** 「ILIKE 成本 ∝ 關鍵字長度」不成立,
/// 實測(2000 篇 / 3MB 表)4000 字的 pattern（1.3ms）並沒有比
/// 100 字（2.4ms）貴 —— 長 pattern 在每個位置都能提早拒絕,反而更快。
///
/// 真正貴的是**命中大量文章的常見詞**：`%後端%` 要 27ms,而列表端點的 `count` 那一半
/// 無法靠 LIMIT 提早結束,一個請求 count + list 併發兩份 ≈ 60ms 的 PG CPU。
/// 那件事由兩層擋,都不在這裡：
/// - `deploy/nginx/nginx.conf` 的 `search` zone（帶 `?q=` 才計數，20r/m）—— 主要防線
/// - `blog_contents.markdown` 的 pg_trgm GIN 索引（migration 20260827000000，拆表時搬過來）—— 讓選擇性高的
///   關鍵字從 2.3ms 降到 0.13ms，但對「全中」的詞無效
///
/// 留這個上限的理由退回到最樸素的那個：**別讓無界的使用者輸入一路走進 SQL 與 log**。
/// 100 字對真實搜尋綽綽有餘（實際輸入多為 2–10 字），成本是零。
pub const MAX_SEARCH_LEN: usize = 100;

/// 關鍵字長度檢查。公開與後台兩條列表共用 —— 後台雖需認證，但成本模型相同，沒有理由放寬。
fn validate_search(q: Option<&str>) -> Result<(), AppError> {
    match q {
        Some(q) if q.chars().count() > MAX_SEARCH_LEN => Err(RequestError::UnprocessableContent(
            format!("搜尋關鍵字上限為 {MAX_SEARCH_LEN} 字"),
        )
        .into()),
        _ => Ok(()),
    }
}

pub async fn get_blogs(
    pool: &Pool<Postgres>,
    page: &PageQuery,
    filter: BlogFilter,
) -> Result<Paginated<PublicBlogListItem>, AppError> {
    let (per_page, offset) = page.to_limit_offset(10);
    // 關鍵字空白視同無過濾；排序只認 oldest，其餘一律 newest
    let query = PublicListQuery {
        tag: filter.tag.as_deref(),
        author: filter.author.as_deref(),
        q: filter.q.as_deref().map(str::trim).filter(|s| !s.is_empty()),
        ascending: filter.sort.as_deref() == Some("oldest"),
        locale: filter.locale.as_deref(),
    };
    validate_search(query.q)?;
    let (total, data) = tokio::try_join!(
        blogs_repo::count_blogs(pool, query.tag, query.author, query.q),
        blogs_repo::get_blogs_with_pagination(pool, per_page, offset, &query),
    )?;
    // 縮圖：封面 URL 存檔時已算好（`cover_url`），整頁一次查 images 表拿版位與模糊預覽；
    // 查不到（外部圖、舊資料沒寬高）就不給
    let urls: Vec<String> = data
        .iter()
        .filter_map(|b| b.cover_url.clone())
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let placeholders: HashMap<String, _> = if urls.is_empty() {
        HashMap::new()
    } else {
        images_repo::get_placeholders_by_urls(pool, &urls)
            .await?
            .into_iter()
            .map(|row| (row.url, row.placeholder))
            .collect()
    };
    let data = data
        .into_iter()
        .map(|b| PublicBlogListItem {
            excerpt: b.excerpt.unwrap_or_default(),
            image_count: b.image_count,
            cover: b.cover_url.and_then(|url| {
                let placeholder = placeholders.get(&url)?.clone();
                Some(BlogCover { url, placeholder })
            }),
            id: b.id,
            title: b.title,
            tags: b.tags,
            created_at: b.created_at,
            updated_at: b.updated_at,
            author_name: b.author_name,
            locales: b.locales,
        })
        .collect();
    Ok(Paginated::new(data, total))
}

/// 單篇公開內文，附上內文站內圖片的寬高 + 模糊預覽（前端先顯示模糊小圖）。
/// 另附前後篇（`prev` 較舊、`next` 較新，全站依 `created_at`），給文章底部的導覽。
/// `locale` 沒有翻譯就回原文（實際語系看回應的 `locale`）。
pub async fn get_blog(
    pool: &Pool<Postgres>,
    id: Uuid,
    locale: Option<&str>,
) -> Result<BlogDetail, AppError> {
    let (blog, prev, next) = tokio::try_join!(
        blogs_repo::get_blog_by_id(pool, id, locale, false),
        blogs_repo::get_neighbor(pool, id, false, locale),
        blogs_repo::get_neighbor(pool, id, true, locale),
    )?;
    let images = image_placeholders(pool, &blog.markdown).await?;
    Ok(BlogDetail {
        blog,
        images,
        prev,
        next,
    })
}

/// 內文站內圖片的版位與模糊預覽，key 是 markdown 裡的圖片 URL
async fn image_placeholders(
    pool: &Pool<Postgres>,
    markdown: &str,
) -> Result<BTreeMap<String, ImagePlaceholder>, AppError> {
    let urls = extract_image_urls(markdown);
    if urls.is_empty() {
        return Ok(BTreeMap::new());
    }
    Ok(images_repo::get_placeholders_by_urls(pool, &urls)
        .await?
        .into_iter()
        .map(|row| (row.url, row.placeholder))
        .collect())
}

/// 後台編輯用的單篇：只看得到自己的（super_admin 全部），**隱藏的也拿得到**，一律回原文、不帶前後篇。
/// 編輯器不能改讀公開的 `get_blog`：隱藏的文章在那邊是 404，會被當成新文章開出空白編輯器，
/// 一存檔就把原文蓋掉。
pub async fn get_admin_blog(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    id: Uuid,
) -> Result<BlogDetail, AppError> {
    require_blog_owner(pool, actor, id).await?;
    let blog = blogs_repo::get_blog_by_id(pool, id, None, true).await?;
    let images = image_placeholders(pool, &blog.markdown).await?;
    Ok(BlogDetail {
        blog,
        images,
        prev: None,
        next: None,
    })
}

/// 文章不存在、或不是自己的（super_admin 例外）→ 404
async fn require_blog_owner(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    id: Uuid,
) -> Result<(), AppError> {
    let author = blogs_repo::get_author(pool, id)
        .await?
        .ok_or(RequestError::NotFound)?;
    actor.require_owner(author)
}

/// 隱藏或重新公開。擁有者檢查同 `upsert_blog`。從隱藏變公開時回可以廣播的內容，其餘回 None。
pub async fn set_hidden(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    id: Uuid,
    hidden: bool,
) -> Result<Option<BlogAnnouncement>, AppError> {
    require_blog_owner(pool, actor, id).await?;
    let changed = blogs_repo::set_hidden(pool, id, hidden).await?;
    Ok(changed.filter(|_| !hidden).map(|title| BlogAnnouncement {
        id,
        title: title.unwrap_or_default(),
    }))
}

/// 後台管理列表（依擁有者過濾；super_admin 傳 None 看全部）。公開列表仍走 get_blogs。
pub async fn get_admin_blogs(
    pool: &Pool<Postgres>,
    owner_id: Option<i64>,
    page: &PageQuery,
    filter: AdminBlogFilter,
) -> Result<Paginated<AdminBlogListItem>, AppError> {
    let (per_page, offset) = page.to_limit_offset(50);
    // 空白字串視同無過濾（前端的空欄位會照送），排序走白名單列舉
    let tag = filter
        .tag
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let q = filter.q.as_deref().map(str::trim).filter(|s| !s.is_empty());
    validate_search(q)?;
    let sort = AdminBlogSort::from_query(filter.sort.as_deref());
    let (total, data) = tokio::try_join!(
        blogs_repo::count_for_owner(pool, owner_id, tag, q),
        blogs_repo::list_for_owner(pool, owner_id, tag, q, sort, per_page, offset),
    )?;
    Ok(Paginated::new(data, total))
}

/// 建立或更新一篇文章。回可以廣播給所有訪客的內容；**文章隱藏中就是 None，標題不能外流**。
///
/// **擁有者檢查在這裡**：既有文章只能改自己的（super_admin 例外），
/// 不存在＝新建、擁有者記為 actor。放在 service 是因為「誰能改這篇」跟寫入是同一個
/// 決策，留在 route 就得靠每個呼叫端自己記得先查一次 author。
pub async fn upsert_blog(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    id: Uuid,
    blog: PutBlog,
) -> Result<Option<BlogAnnouncement>, AppError> {
    let existing_locale = match blogs_repo::get_author_and_locale(pool, id).await? {
        Some((author, locale)) => {
            actor.require_owner(author)?;
            Some(locale)
        }
        None => None,
    };
    let original = resolve_original_locale(existing_locale, blog.locale)?;
    upsert_blog_inner(pool, id, blog, original, actor.id).await
}

/// 存檔前後的圖片差異：`(存檔後仍引用的, 不再引用的)`，範圍是所有語系的內容。
/// `existing` 是存檔前的全部內容，`writes` 是這次要寫的（`None` = 刪掉該語系）。
///
/// ⚠️ 不能只看原文：只有英文版在用的圖（例如重畫成英文的圖表）會在下次改原文時被當成沒人用。
/// 別篇文章的引用不在這裡算，由 `mark_images_unused_by_urls_in_tx` 查。
/// 這次沒送的語系維持原樣，它們的圖也算仍在引用。
fn diff_images(
    existing: &[(ContentLocale, String)],
    writes: &BTreeMap<ContentLocale, Option<String>>,
) -> (Vec<String>, Vec<String>) {
    let untouched = existing
        .iter()
        .filter(|(locale, _)| !writes.contains_key(locale))
        .map(|(_, markdown)| markdown);
    let kept: HashSet<String> = writes
        .values()
        .flatten()
        .chain(untouched)
        .flat_map(|markdown| extract_image_urls(markdown))
        .collect();
    let orphaned: HashSet<String> = existing
        .iter()
        .flat_map(|(_, markdown)| extract_image_urls(markdown))
        .filter(|url| !kept.contains(url))
        .collect();
    (kept.into_iter().collect(), orphaned.into_iter().collect())
}

/// 決定這次存檔的原文語系。`existing` = 既有文章的（None = 新文章），`requested` = body 的 `locale`。
fn resolve_original_locale(
    existing: Option<ContentLocale>,
    requested: Option<ContentLocale>,
) -> Result<ContentLocale, AppError> {
    match (existing, requested) {
        // 換原文語系等於換掉「沒有翻譯時要顯示哪一份」，不該是一次存檔的副作用
        (Some(existing), Some(requested)) if existing != requested => {
            Err(RequestError::UnprocessableContent("不能變更既有文章的原文語系".into()).into())
        }
        (existing, requested) => Ok(existing.or(requested).unwrap_or(ContentLocale::ZhTw)),
    }
}

async fn upsert_blog_inner(
    pool: &Pool<Postgres>,
    id: Uuid,
    blog: PutBlog,
    original: ContentLocale,
    author_id: i64,
) -> Result<Option<BlogAnnouncement>, AppError> {
    let mut writes = blog.translations;
    if writes.contains_key(&original) {
        return Err(RequestError::UnprocessableContent(
            "translations 不可包含原文語系，原文請放 markdown".into(),
        )
        .into());
    }
    if writes
        .values()
        .flatten()
        .any(|markdown| markdown.trim().is_empty())
    {
        return Err(RequestError::UnprocessableContent("翻譯內容不可為空".into()).into());
    }
    let title = extract_title(&blog.markdown).unwrap_or_default();
    writes.insert(original, Some(blog.markdown));

    let existing = blogs_repo::list_markdowns(pool, id).await?;
    let (new_urls, orphaned_urls) = diff_images(&existing, &writes);

    let mut tx = pool.begin().await?;
    let hidden =
        blogs_repo::upsert_blog_in_tx(&mut tx, id, original, author_id, blog.hidden).await?;
    let tag_ids = blog_tags::resolve_or_create_in_tx(&mut tx, blog.tags).await?;
    tags_repo::set_blog_tags(&mut tx, id, &tag_ids).await?;
    for (locale, markdown) in writes {
        match markdown {
            Some(markdown) => {
                blogs_repo::upsert_content_in_tx(
                    &mut tx,
                    id,
                    locale,
                    &markdown,
                    extract_title(&markdown).as_deref(),
                    &list_summary(&markdown),
                )
                .await?;
            }
            None => blogs_repo::delete_content_in_tx(&mut tx, id, locale).await?,
        }
    }
    if !new_urls.is_empty() {
        images_repo::mark_images_active_by_urls_in_tx(&mut tx, &new_urls).await?;
    }
    if !orphaned_urls.is_empty() {
        images_repo::mark_images_unused_by_urls_in_tx(&mut tx, &orphaned_urls).await?;
    }
    tx.commit().await?;

    Ok((!hidden).then_some(BlogAnnouncement { id, title }))
}

/// 刪文，並把別篇沒在用的圖標成 unused（檔案由排程滿 7 天後才刪）。
/// 擁有者檢查同 `upsert_blog`；文章不存在 → 404。
pub async fn delete_blog_with_images(
    pool: &Pool<Postgres>,
    actor: &AuthenticatedUser,
    id: Uuid,
) -> Result<(), AppError> {
    require_blog_owner(pool, actor, id).await?;
    delete_blog_with_images_inner(pool, id).await
}

async fn delete_blog_with_images_inner(pool: &Pool<Postgres>, id: Uuid) -> Result<(), AppError> {
    // 翻譯由 FK 連帶刪除，但它們引用的圖要一起標成 unused
    let upload_urls: Vec<String> = blogs_repo::list_markdowns(pool, id)
        .await?
        .iter()
        .flat_map(|(_, markdown)| extract_image_urls(markdown))
        .collect();

    let mut tx = pool.begin().await?;
    blogs_repo::delete_blog_in_tx(&mut tx, id).await?;
    if !upload_urls.is_empty() {
        images_repo::mark_images_unused_by_urls_in_tx(&mut tx, &upload_urls).await?;
    }
    tx.commit().await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        diff_images, extract_image_urls, extract_title, first_image_url, list_summary,
        make_excerpt, resolve_original_locale, validate_search, EXCERPT_MAX_CHARS, MAX_SEARCH_LEN,
    };
    use crate::structs::blogs::ContentLocale::{self, En, Ja, ZhTw};
    use std::collections::BTreeMap;

    #[test]
    fn diff_images_counts_every_locale() {
        let img = |name: &str| format!("![x](https://m/{name}.webp)");
        let url = |name: &str| format!("https://m/{name}.webp");
        let writes = |items: Vec<(ContentLocale, Option<String>)>| -> BTreeMap<_, _> {
            items.into_iter().collect()
        };
        let sorted = |(mut kept, mut orphaned): (Vec<String>, Vec<String>)| {
            kept.sort();
            orphaned.sort();
            (kept, orphaned)
        };
        let existing = [(ZhTw, img("zh")), (En, img("en")), (Ja, img("ja"))];

        // 只改原文（後台編輯器）：沒送的翻譯還在，它們的圖不能變成孤兒
        assert_eq!(
            sorted(diff_images(
                &existing,
                &writes(vec![(ZhTw, Some(img("new")))])
            )),
            (vec![url("en"), url("ja"), url("new")], vec![url("zh")])
        );
        // 換掉英文版、刪掉日文版：兩邊的舊圖都是孤兒
        let w = writes(vec![
            (ZhTw, Some(img("zh"))),
            (En, Some(img("en2"))),
            (Ja, None),
        ]);
        assert_eq!(
            sorted(diff_images(&existing, &w)),
            (vec![url("en2"), url("zh")], vec![url("en"), url("ja")])
        );
        // 新文章
        assert_eq!(
            sorted(diff_images(&[], &writes(vec![(ZhTw, Some(img("zh")))]))),
            (vec![url("zh")], vec![])
        );
    }

    #[test]
    fn original_locale_is_fixed_at_creation() {
        assert_eq!(resolve_original_locale(None, None).unwrap(), ZhTw);
        assert_eq!(resolve_original_locale(None, Some(En)).unwrap(), En);
        // 後台編輯器不送 locale：英文原創的文章不能因此變成中文
        assert_eq!(resolve_original_locale(Some(En), None).unwrap(), En);
        assert_eq!(resolve_original_locale(Some(En), Some(En)).unwrap(), En);
        assert!(resolve_original_locale(Some(En), Some(ZhTw)).is_err());
    }

    #[test]
    fn first_image_url_takes_only_the_first() {
        let md = "# 標題\n\n文字\n\n![image](https://media.example/a.webp)\n![x](https://media.example/b.webp)";
        assert_eq!(
            first_image_url(md).as_deref(),
            Some("https://media.example/a.webp")
        );
        assert_eq!(first_image_url("沒有圖"), None);
    }

    /// 網址多抓到標題就比不中 images 表，圖不會被標成使用中（清理前會再查文章內容，所以不會誤刪，但狀態是錯的）
    #[test]
    fn image_url_excludes_title_and_angle_brackets() {
        let md = r#"![a](https://m/1.webp "標題") ![b](https://m/2.webp '標題')
![c](<https://m/3.webp>) ![d]( https://m/4.webp ) ![](https://m/5.webp)"#;
        let want: Vec<String> = (1..=5).map(|n| format!("https://m/{n}.webp")).collect();
        assert_eq!(extract_image_urls(md), want);
        assert_eq!(list_summary(md).image_count, 5);
    }

    #[test]
    fn excerpt_strips_markdown_and_headings() {
        let md = "# 標題\n\n**粗體**與[連結](https://x.y)\n\n![圖](a.png)\n\n```rs\n# 不是標題\n```\n- 清單";
        assert_eq!(make_excerpt(md), "粗體與連結 清單");
    }

    #[test]
    fn excerpt_drops_footnotes() {
        assert_eq!(
            make_excerpt("# 標題\n\n內文[^1]，結尾。\n\n[^1]: 註腳內容"),
            "內文，結尾。"
        );
    }

    /// 小節標題不進摘要，否則會變成「起因：網站怎麼有點慢 本站的主機…」
    #[test]
    fn excerpt_skips_section_headings() {
        let md = "# 標題\n\n## 起因：網站怎麼有點慢\n\n本站的主機放在東京。\n\n## 調查\n\n先問 Cloudflare。";
        assert_eq!(make_excerpt(md), "本站的主機放在東京。 先問 Cloudflare。");
    }

    /// 相簿文：只有一行連結 + 標題 + 圖片 → 空摘要（前端改顯示照片張數）；
    /// 句子裡的連結照樣保留文字
    #[test]
    fn excerpt_skips_link_only_lines() {
        let md = "# 咖啡店\n* [google map](https://maps.app.goo.gl/x)\n\n# 圖片紀錄\n![image](https://m/a.webp)\n![image](https://m/b.webp)";
        assert_eq!(make_excerpt(md), "");
        assert_eq!(
            make_excerpt("[單獨連結](https://a)\n\n1. [清單連結](https://b)"),
            ""
        );
        assert_eq!(
            make_excerpt("詳見[這裡](https://a)的說明"),
            "詳見這裡的說明"
        );
    }

    #[test]
    fn list_summary_counts_images() {
        let md = "# 標題\n![a](https://m/a.webp)\n文字 ![b](https://x/b.png)";
        let s = list_summary(md);
        assert_eq!(s.image_count, 2);
        assert_eq!(s.cover_url.as_deref(), Some("https://m/a.webp"));
        assert_eq!(list_summary("沒有圖").image_count, 0);
    }

    #[test]
    fn excerpt_truncates_by_chars_not_bytes() {
        let md = "字".repeat(EXCERPT_MAX_CHARS + 5);
        let out = make_excerpt(&md);
        assert_eq!(out.chars().count(), EXCERPT_MAX_CHARS + 1);
        assert!(out.ends_with('…'));
        // 剛好上限不加省略號
        assert_eq!(
            make_excerpt(&"字".repeat(EXCERPT_MAX_CHARS)),
            "字".repeat(EXCERPT_MAX_CHARS)
        );
    }

    #[test]
    fn excerpt_drops_table_separator() {
        assert_eq!(
            make_excerpt("| a | b |\n|---|:-:|\n| 1 | 2 |"),
            "| a | b | | 1 | 2 |"
        );
    }

    #[test]
    fn title_is_the_first_heading() {
        let md = "# 標題\n\n內文\n\n## 小節 A\n\n### 更小的\n";
        assert_eq!(extract_title(md).as_deref(), Some("標題"));
    }

    /// 標題會進列表卡片 / WS 廣播 / SEO title。
    /// code block 裡的 `#` 註解若被當成標題，整篇文章的標題就變成一行程式碼註解
    #[test]
    fn ignores_hashes_inside_fenced_code_blocks() {
        let md = "```bash\n# 這是註解不是標題\necho hi\n```\n\n# 真標題\n";
        assert_eq!(extract_title(md).as_deref(), Some("真標題"));
    }

    #[test]
    fn strips_closing_hashes_and_trailing_space() {
        assert_eq!(
            extract_title("## 置中式標題 ##\n").as_deref(),
            Some("置中式標題")
        );
        assert_eq!(
            extract_title("# 有尾巴空白   \n").as_deref(),
            Some("有尾巴空白")
        );
    }

    /// `#hashtag`（無空白）與 7 個以上的 `#` 都不是 markdown 標題
    #[test]
    fn requires_space_and_at_most_six_hashes() {
        assert!(extract_title("#沒空白\n").is_none());
        assert!(extract_title("####### 七個井字\n").is_none());
    }

    #[test]
    fn no_headings_yields_no_title() {
        assert!(extract_title("只有內文，沒有任何標題").is_none());
    }

    #[test]
    fn search_accepts_none_and_short_keywords() {
        assert!(validate_search(None).is_ok());
        assert!(validate_search(Some("rust")).is_ok());
        assert!(validate_search(Some("繁體中文關鍵字")).is_ok());
    }

    /// 界線本身：剛好 100 字放行、101 字擋下
    #[test]
    fn search_length_is_capped_at_the_boundary() {
        let ok = "字".repeat(MAX_SEARCH_LEN);
        let too_long = "字".repeat(MAX_SEARCH_LEN + 1);
        assert!(validate_search(Some(&ok)).is_ok());
        assert!(validate_search(Some(&too_long)).is_err());
    }

    /// 上限算的是字元不是 bytes —— 用 `len()` 的話 34 個中文字（102 bytes）就會被誤殺
    #[test]
    fn search_length_counts_chars_not_bytes() {
        let cjk = "字".repeat(MAX_SEARCH_LEN);
        assert!(cjk.len() > MAX_SEARCH_LEN, "前提：中文一字多於 1 byte");
        assert!(validate_search(Some(&cjk)).is_ok());
    }
}
