use crate::{
    errors::{AppError, RequestError},
    structs::blog_tags::{TagCount, TagLabelRow, TagLabels},
};
use sqlx::{PgConnection, Pool, Postgres};

/// 撞到 slug 或名稱的唯一索引 → 409。service 已先查過，這裡接的是兩個請求同時寫的情況
fn map_unique(e: sqlx::Error) -> AppError {
    match e {
        sqlx::Error::Database(db) if db.is_unique_violation() => {
            RequestError::Conflict("標籤代號或名稱已被使用".into()).into()
        }
        e => e.into(),
    }
}

/// 全部標籤的各語系名稱（含沒有文章在用的），依 slug 排
pub async fn list_labels(pool: &Pool<Postgres>) -> Result<Vec<TagLabelRow>, AppError> {
    Ok(sqlx::query_as(
        "SELECT t.slug, l.locale, l.label FROM tags t JOIN tag_labels l ON l.tag_id = t.id
         ORDER BY t.slug, l.locale",
    )
    .fetch_all(pool)
    .await?)
}

/// 每個標籤的文章數；篇數多到少、同篇數依代號
/// author=Some(name) → 只算該 admin（users.name）的文章（作者頁側欄用，條件同 `blogs::PUBLIC_FILTER` 的 $2）
pub async fn counts(
    pool: &Pool<Postgres>,
    author: Option<&str>,
) -> Result<Vec<TagCount>, AppError> {
    Ok(sqlx::query_as(
        r#"
            SELECT t.slug AS tag, COUNT(*) AS count
            FROM blog_tags bt
            JOIN tags t ON t.id = bt.tag_id
            JOIN blogs b ON b.id = bt.blog_id
            LEFT JOIN users u ON u.id = b.author_id
            WHERE ($1::text IS NULL OR u.name = $1)
            GROUP BY t.slug
            ORDER BY count DESC, t.slug
            "#,
    )
    .bind(author)
    .fetch_all(pool)
    .await?)
}

pub async fn find_by_slug(conn: &mut PgConnection, slug: &str) -> Result<Option<i64>, AppError> {
    Ok(sqlx::query_scalar("SELECT id FROM tags WHERE slug = $1")
        .bind(slug)
        .fetch_optional(conn)
        .await?)
}

/// 用任一語系的名稱或代號找標籤（不分大小寫）。
/// 寫入端保證一個字串只會對到一個標籤（`services::blog_tags::ensure_names_free`）；
/// 排序是給 migration 帶進來的舊資料用的：萬一重複，以中文名為準，結果才固定。
pub async fn find_by_name(conn: &mut PgConnection, name: &str) -> Result<Option<i64>, AppError> {
    Ok(sqlx::query_scalar(
        r#"
            SELECT t.id
            FROM tags t
            JOIN tag_labels l ON l.tag_id = t.id
            WHERE t.slug = lower($1) OR lower(l.label) = lower($1)
            ORDER BY (l.locale = 'zh-TW' AND lower(l.label) = lower($1)) DESC,
                     (t.slug = lower($1)) DESC, t.id
            LIMIT 1
            "#,
    )
    .bind(name)
    .fetch_optional(conn)
    .await?)
}

pub async fn insert(
    conn: &mut PgConnection,
    slug: &str,
    labels: &TagLabels,
) -> Result<i64, AppError> {
    let id: i64 = sqlx::query_scalar("INSERT INTO tags (slug) VALUES ($1) RETURNING id")
        .bind(slug)
        .fetch_one(&mut *conn)
        .await
        .map_err(map_unique)?;
    insert_labels(conn, id, labels).await?;
    Ok(id)
}

/// 代號與各語系名稱整組換掉（沒給的語系 = 刪掉該語系的名稱）
pub async fn update(
    conn: &mut PgConnection,
    id: i64,
    slug: &str,
    labels: &TagLabels,
) -> Result<(), AppError> {
    sqlx::query("UPDATE tags SET slug = $2 WHERE id = $1")
        .bind(id)
        .bind(slug)
        .execute(&mut *conn)
        .await
        .map_err(map_unique)?;
    sqlx::query("DELETE FROM tag_labels WHERE tag_id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    insert_labels(conn, id, labels).await
}

async fn insert_labels(
    conn: &mut PgConnection,
    id: i64,
    labels: &TagLabels,
) -> Result<(), AppError> {
    for (locale, label) in labels {
        sqlx::query("INSERT INTO tag_labels (tag_id, locale, label) VALUES ($1, $2, $3)")
            .bind(id)
            .bind(*locale)
            .bind(label)
            .execute(&mut *conn)
            .await
            .map_err(map_unique)?;
    }
    Ok(())
}

/// 換掉一篇文章的標籤，順序照 `tag_ids`（不可重複）
pub async fn set_blog_tags(
    conn: &mut PgConnection,
    blog_id: uuid::Uuid,
    tag_ids: &[i64],
) -> Result<(), AppError> {
    sqlx::query("DELETE FROM blog_tags WHERE blog_id = $1")
        .bind(blog_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO blog_tags (blog_id, tag_id, position)
         SELECT $1, tag_id, position FROM unnest($2::bigint[]) WITH ORDINALITY AS u (tag_id, position)",
    )
    .bind(blog_id)
    .bind(tag_ids)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// 把 `from` 併進 `into` 並刪掉 `from`，回原本掛 `from` 的文章數。
/// 兩個都有的文章只留 `into`；不動 `blogs.updated_at`（分類維護不是內容編輯）。
pub async fn merge(conn: &mut PgConnection, from: i64, into: i64) -> Result<u64, AppError> {
    sqlx::query(
        "INSERT INTO blog_tags (blog_id, tag_id, position)
         SELECT blog_id, $2, position FROM blog_tags WHERE tag_id = $1
         ON CONFLICT (blog_id, tag_id) DO NOTHING",
    )
    .bind(from)
    .bind(into)
    .execute(&mut *conn)
    .await?;
    delete(conn, from).await
}

/// 刪掉標籤（文章上的也一起移除），回原本掛它的文章數
pub async fn delete(conn: &mut PgConnection, id: i64) -> Result<u64, AppError> {
    let affected = sqlx::query("DELETE FROM blog_tags WHERE tag_id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await?
        .rows_affected();
    sqlx::query("DELETE FROM tags WHERE id = $1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    Ok(affected)
}
