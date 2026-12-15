use crate::{
    errors::AppError,
    structs::blogs::{
        AdminBlogListItem, AdminBlogSort, BlogNeighbor, ContentLocale, DbBlog, ListSummary,
        PublicBlogRow, PublicListQuery, TagCount,
    },
};
use sqlx::{PgConnection, Pool, Postgres};

/// 公開列表的篩選條件（$1..$3，依賴 `blogs b` / `users u` 兩個 alias）。
/// 被 `get_blogs_with_pagination` 與 `count_blogs` 共用 —— **兩邊 bind 順序必須一致**，
/// 加參數要同時改；條件寫兩份就是 `total` 與 `data` 對不上的來源。
///
/// 關鍵字（$3）比對內文**與標籤**（標籤有、內文沒寫這個字的文章也要搜得到）。
/// 內文是**任一語系**有就算：英文版才有的字，在中文列表也搜得到那篇。
/// 內文那半是獨立子查詢，吃得到 `blog_contents.markdown` 的 trgm 索引；
/// 成本模型見 `services::blogs::MAX_SEARCH_LEN` 的說明。
const PUBLIC_FILTER: &str = "($1::text IS NULL OR b.tags @> ARRAY[$1])
              AND ($2::text IS NULL OR u.name = $2)
              AND ($3::text IS NULL
                   OR b.id IN (SELECT blog_id FROM blog_contents WHERE markdown ILIKE '%' || $3 || '%')
                   OR EXISTS (SELECT 1 FROM unnest(b.tags) AS t WHERE t ILIKE '%' || $3 || '%'))";

/// 這篇有哪些語系的版本，原文在最前
const LOCALES: &str = "ARRAY(
                SELECT x.locale FROM blog_contents x WHERE x.blog_id = b.id
                ORDER BY x.locale <> b.original_locale, x.locale
            ) AS locales";

/// 接上要顯示的那份內容（alias `c`）：有 `locale_param`（`$n`，可為 NULL）的版本就用它，沒有就用原文。
/// 標題、摘要、封面、內文都從同一列拿，不會一半翻譯一半原文。文章表要 alias 成 `b`。
/// 用 INNER JOIN：原文那列跟文章在同一個 transaction 寫入，而且 service 不讓刪，一定存在。
fn content_join(locale_param: &str) -> String {
    format!(
        "JOIN LATERAL (
                SELECT x.* FROM blog_contents x
                WHERE x.blog_id = b.id AND x.locale IN ({locale_param}, b.original_locale)
                ORDER BY x.locale = b.original_locale
                LIMIT 1
            ) c ON true"
    )
}

/// 後台列表的篩選條件（$1..$3）。被 `list_for_owner` 與 `count_for_owner` 共用 ——
/// **兩邊 bind 順序必須一致**（理由同 `PUBLIC_FILTER`：條件寫兩份就是 `total` 與 `data` 對不上的來源）。
/// 表一律 alias 成 `b`。
/// 關鍵字同樣比對內文與標籤（同 `PUBLIC_FILTER`）。
const OWNER_FILTER: &str = "($1::bigint IS NULL OR b.author_id = $1)
              AND ($2::text IS NULL OR b.tags @> ARRAY[$2])
              AND ($3::text IS NULL
                   OR b.id IN (SELECT blog_id FROM blog_contents WHERE markdown ILIKE '%' || $3 || '%')
                   OR EXISTS (SELECT 1 FROM unnest(b.tags) AS t WHERE t ILIKE '%' || $3 || '%'))";

pub async fn get_blogs_with_pagination(
    pool: &Pool<Postgres>,
    limit: i64,
    offset: i64,
    query: &PublicListQuery<'_>,
) -> Result<Vec<PublicBlogRow>, AppError> {
    // 排序方向白名單化後直接內插（不可 bind ORDER BY）；其餘條件仍走 bind 防注入
    let order = if query.ascending { "ASC" } else { "DESC" };
    let content = content_join("$6");
    let sql = format!(
        r#"
            SELECT b.id, c.title, b.tags, c.excerpt, c.cover_url, c.image_count,
                   b.created_at, b.updated_at, u.name AS author_name, {LOCALES}
            FROM blogs b
            {content}
            LEFT JOIN users u ON u.id = b.author_id
            WHERE {PUBLIC_FILTER}
            ORDER BY b.created_at {order}
            LIMIT $4 OFFSET $5
            "#,
    );
    sqlx::query_as(&sql)
        .bind(query.tag)
        .bind(query.author)
        .bind(query.q)
        .bind(limit)
        .bind(offset)
        .bind(query.locale)
        .fetch_all(pool)
        .await
        .map_err(AppError::from)
}

/// 資料隔離用：取某文章的擁有者 id。外層 None = 文章不存在（＝視為新建）；內層 = author_id。
pub async fn get_author(
    pool: &Pool<Postgres>,
    id: uuid::Uuid,
) -> Result<Option<Option<i64>>, AppError> {
    let row: Option<(Option<i64>,)> = sqlx::query_as("SELECT author_id FROM blogs WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|(author,)| author))
}

/// 後台管理列表（依擁有者過濾）。`owner_id = None` → super_admin 看全部。公開列表不走這支。
///
/// 回 `AdminBlogListItem` 而非 `DbBlog`：清單不需要 `markdown`，一頁 50 篇的全文
/// 沒有任何呼叫端會用（見該型別的註解）。
pub async fn list_for_owner(
    pool: &Pool<Postgres>,
    owner_id: Option<i64>,
    tag: Option<&str>,
    q: Option<&str>,
    sort: AdminBlogSort,
    limit: i64,
    offset: i64,
) -> Result<Vec<AdminBlogListItem>, AppError> {
    // ORDER BY 不可 bind，只能內插；來源是封閉列舉（`AdminBlogSort::order_by`），非 query 字串
    let order_by = sort.order_by();
    sqlx::query_as(&format!(
        r#"
            SELECT b.id, c.title, b.tags, b.created_at, b.updated_at
            FROM blogs b
            JOIN blog_contents c ON c.blog_id = b.id AND c.locale = b.original_locale
            WHERE {OWNER_FILTER}
            ORDER BY {order_by}
            LIMIT $4 OFFSET $5
            "#
    ))
    .bind(owner_id)
    .bind(tag)
    .bind(q)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await
    .map_err(AppError::from)
}

pub async fn count_for_owner(
    pool: &Pool<Postgres>,
    owner_id: Option<i64>,
    tag: Option<&str>,
    q: Option<&str>,
) -> Result<i64, AppError> {
    sqlx::query_scalar(&format!(
        "SELECT COUNT(*) FROM blogs b WHERE {OWNER_FILTER}"
    ))
    .bind(owner_id)
    .bind(tag)
    .bind(q)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

/// 單篇內文。有 `locale` 的版本就回那份，沒有（或 None）回原文；實際語系在 `DbBlog.locale`。
pub async fn get_blog_by_id(
    pool: &Pool<Postgres>,
    id: uuid::Uuid,
    locale: Option<&str>,
) -> Result<DbBlog, AppError> {
    let content = content_join("$2");
    sqlx::query_as(&format!(
        r#"
            SELECT b.id, c.markdown, c.title, b.tags, b.created_at, b.updated_at,
                   u.name AS author_name, c.locale, {LOCALES}
            FROM blogs b
            {content}
            LEFT JOIN users u ON u.id = b.author_id
            WHERE b.id = $1
            "#
    ))
    .bind(id)
    .bind(locale)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

/// 文章的相鄰篇（全站、依 `created_at`，同時間再比 id 讓順序穩定）。
/// `newer = true` 取下一篇較新的，`false` 取較舊的；沒有就是 None。
/// 文章本身不存在時兩邊都回 None（呼叫端先查過本體，這裡不再分辨）。標題語系同 `get_blog_by_id`。
pub async fn get_neighbor(
    pool: &Pool<Postgres>,
    id: uuid::Uuid,
    newer: bool,
    locale: Option<&str>,
) -> Result<Option<BlogNeighbor>, AppError> {
    // 比較方向與排序白名單化後內插（不可 bind）；id 仍走 bind
    let (cmp, order) = if newer { (">", "ASC") } else { ("<", "DESC") };
    let content = content_join("$2");
    let sql = format!(
        r#"
            SELECT b.id, c.title
            FROM blogs cur
            JOIN blogs b ON (b.created_at, b.id) {cmp} (cur.created_at, cur.id)
            {content}
            WHERE cur.id = $1
            ORDER BY b.created_at {order}, b.id {order}
            LIMIT 1
            "#,
    );
    sqlx::query_as(&sql)
        .bind(id)
        .bind(locale)
        .fetch_optional(pool)
        .await
        .map_err(AppError::from)
}

pub async fn count_blogs(
    pool: &Pool<Postgres>,
    tag: Option<&str>,
    author: Option<&str>,
    q: Option<&str>,
) -> Result<i64, AppError> {
    sqlx::query_scalar(&format!(
        r#"
            SELECT COUNT(*)
            FROM blogs b
            LEFT JOIN users u ON u.id = b.author_id
            WHERE {PUBLIC_FILTER}
            "#
    ))
    .bind(tag)
    .bind(author)
    .bind(q)
    .fetch_one(pool)
    .await
    .map_err(AppError::from)
}

pub async fn get_all_tags(pool: &Pool<Postgres>) -> Result<Vec<String>, AppError> {
    sqlx::query_scalar(
        r#"
            SELECT DISTINCT unnest(tags) AS tag
            FROM blogs
            ORDER BY tag
            "#,
    )
    .fetch_all(pool)
    .await
    .map_err(AppError::from)
}

/// 每個 tag 的文章數（公開列表側欄用）；篇數多到少、同篇數依名稱
/// author=Some(name) → 只算該 admin（users.name）的文章（作者頁側欄用，條件同 `PUBLIC_FILTER` 的 $2）
pub async fn get_tag_counts(
    pool: &Pool<Postgres>,
    author: Option<&str>,
) -> Result<Vec<TagCount>, AppError> {
    sqlx::query_as(
        r#"
            SELECT tag, COUNT(*) AS count
            FROM blogs b
            LEFT JOIN users u ON u.id = b.author_id
            CROSS JOIN LATERAL unnest(b.tags) AS tag
            WHERE ($1::text IS NULL OR u.name = $1)
            GROUP BY tag
            ORDER BY count DESC, tag
            "#,
    )
    .bind(author)
    .fetch_all(pool)
    .await
    .map_err(AppError::from)
}

/// 全站改名/合併 tag：把 `from` 換成 `to`，並去重（原本同時有兩者的文章不會出現重複）。
/// owner=None → super_admin 動全部；Some(id) → 只動自己的文章。不動 updated_at（taxonomy 維護非內容編輯）。
/// 回傳受影響文章數。
pub async fn rename_tag(
    pool: &Pool<Postgres>,
    owner: Option<i64>,
    from: &str,
    to: &str,
) -> Result<u64, AppError> {
    let result = sqlx::query(
        r#"
            UPDATE blogs
            SET tags = ARRAY(SELECT DISTINCT unnest(array_replace(tags, $1, $2)) ORDER BY 1)
            WHERE tags @> ARRAY[$1]
              AND ($3::bigint IS NULL OR author_id = $3)
            "#,
    )
    .bind(from)
    .bind(to)
    .bind(owner)
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

/// 全站移除某 tag（保留其餘 tag 順序）。owner 語意同 `rename_tag`。回傳受影響文章數。
pub async fn delete_tag(
    pool: &Pool<Postgres>,
    owner: Option<i64>,
    tag: &str,
) -> Result<u64, AppError> {
    let result = sqlx::query(
        r#"
            UPDATE blogs
            SET tags = array_remove(tags, $1)
            WHERE tags @> ARRAY[$1]
              AND ($2::bigint IS NULL OR author_id = $2)
            "#,
    )
    .bind(tag)
    .bind(owner)
    .execute(pool)
    .await?;
    Ok(result.rows_affected())
}

pub async fn delete_blog_in_tx(conn: &mut PgConnection, id: uuid::Uuid) -> Result<(), AppError> {
    sqlx::query("DELETE FROM blogs WHERE id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await?;

    Ok(())
}

/// 既有文章的原文語系；文章不存在回 None。
pub async fn get_original_locale(
    pool: &Pool<Postgres>,
    id: uuid::Uuid,
) -> Result<Option<ContentLocale>, AppError> {
    Ok(
        sqlx::query_scalar("SELECT original_locale FROM blogs WHERE id = $1")
            .bind(id)
            .fetch_optional(pool)
            .await?,
    )
}

/// 寫入文章本體（各語系共用的資料）。內容另由 `upsert_content_in_tx` 寫，**兩者要在同一個 transaction**。
pub async fn upsert_blog_in_tx(
    conn: &mut PgConnection,
    id: uuid::Uuid,
    tags: &[String],
    original_locale: ContentLocale,
    author_id: i64,
) -> Result<(), AppError> {
    // author_id / original_locale 只在 INSERT 生效；UPDATE 不動它們 → 保留原始擁有者與原文語系
    sqlx::query(
        r#"
            INSERT INTO blogs (id, tags, original_locale, author_id, created_at, updated_at)
            VALUES ($1, $2, $3, $4, NOW(), NOW())
            ON CONFLICT (id)
            DO UPDATE SET tags = EXCLUDED.tags, updated_at = NOW()
            "#,
    )
    .bind(id)
    .bind(tags)
    .bind(original_locale)
    .bind(author_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// 寫入一個語系的內容。`title` / `summary` 由 service 從 markdown 算好一併寫入 ——
/// 它們是 markdown 的衍生值，必須跟 markdown 同一條 SQL 寫，否則列表會顯示舊摘要。
pub async fn upsert_content_in_tx(
    conn: &mut PgConnection,
    blog_id: uuid::Uuid,
    locale: ContentLocale,
    markdown: &str,
    title: Option<&str>,
    summary: &ListSummary,
) -> Result<(), AppError> {
    sqlx::query(
        r#"
            INSERT INTO blog_contents (blog_id, locale, markdown, title, excerpt, cover_url, image_count)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (blog_id, locale)
            DO UPDATE SET
                markdown = EXCLUDED.markdown,
                title = EXCLUDED.title,
                excerpt = EXCLUDED.excerpt,
                cover_url = EXCLUDED.cover_url,
                image_count = EXCLUDED.image_count,
                updated_at = NOW()
            "#,
    )
    .bind(blog_id)
    .bind(locale)
    .bind(markdown)
    .bind(title)
    .bind(&summary.excerpt)
    .bind(summary.cover_url.as_deref())
    .bind(summary.image_count)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// 刪掉一個語系的內容。**不可用在原文**（讀取端靠原文一定存在），由 service 擋。
pub async fn delete_content_in_tx(
    conn: &mut PgConnection,
    blog_id: uuid::Uuid,
    locale: ContentLocale,
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM blog_contents WHERE blog_id = $1 AND locale = $2")
        .bind(blog_id)
        .bind(locale)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// 一篇文章所有語系的 markdown。文章不存在就是空的。
pub async fn list_markdowns(
    pool: &Pool<Postgres>,
    id: uuid::Uuid,
) -> Result<Vec<(ContentLocale, String)>, AppError> {
    Ok(
        sqlx::query_as("SELECT locale, markdown FROM blog_contents WHERE blog_id = $1")
            .bind(id)
            .fetch_all(pool)
            .await?,
    )
}

/// 尚未算過摘要的內容（`excerpt IS NULL`）：(文章 id, 語系, markdown)。給啟動時的回填用。
pub async fn list_missing_summary(
    pool: &Pool<Postgres>,
) -> Result<Vec<(uuid::Uuid, ContentLocale, String)>, AppError> {
    Ok(
        sqlx::query_as("SELECT blog_id, locale, markdown FROM blog_contents WHERE excerpt IS NULL")
            .fetch_all(pool)
            .await?,
    )
}

/// 回填一份的摘要。`excerpt IS NULL` 條件讓它不會蓋掉回填期間剛存檔寫進去的新值。
pub async fn set_summary_if_missing(
    pool: &Pool<Postgres>,
    blog_id: uuid::Uuid,
    locale: ContentLocale,
    summary: &ListSummary,
) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE blog_contents SET excerpt = $3, cover_url = $4, image_count = $5
         WHERE blog_id = $1 AND locale = $2 AND excerpt IS NULL",
    )
    .bind(blog_id)
    .bind(locale)
    .bind(&summary.excerpt)
    .bind(summary.cover_url.as_deref())
    .bind(summary.image_count)
    .execute(pool)
    .await?;
    Ok(())
}
