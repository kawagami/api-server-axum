use crate::errors::{AppError, RequestError};
use crate::structs::images::{ImageRecord, ImageSummary, UrlPlaceholder};
use crate::structs::pagination::Paginated;
use sqlx::{PgConnection, Pool, Postgres};

const RECORD_COLUMNS: &str =
    "id, storage_key, url, status, width, height, blur_data_url, size_bytes";

/// `list` 內 data 與 total 兩個查詢共用的篩選條件（$1..$2）。**兩邊 bind 順序必須一致**。
const LIST_FILTER: &str = "($1::text IS NULL OR status = $1)
           AND ($2::bigint IS NULL OR owner_id = $2)";

/// `owner_id = None` → 不過濾（super_admin 看全部）；`Some(id)` → 只列該擁有者。
pub async fn list(
    pool: &Pool<Postgres>,
    status: Option<&str>,
    owner_id: Option<i64>,
    limit: i64,
    offset: i64,
) -> Result<Paginated<ImageRecord>, AppError> {
    let data = sqlx::query_as(&format!(
        "SELECT {RECORD_COLUMNS} FROM images
         WHERE {LIST_FILTER}
         ORDER BY id DESC LIMIT $3 OFFSET $4"
    ))
    .bind(status)
    .bind(owner_id)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?;

    let total: i64 =
        sqlx::query_scalar(&format!("SELECT COUNT(*) FROM images WHERE {LIST_FILTER}"))
            .bind(status)
            .bind(owner_id)
            .fetch_one(pool)
            .await?;

    Ok(Paginated::new(data, total))
}

/// 張數與容量一次掃完（擁有者過濾同 [`list`]）。
pub async fn summary(
    pool: &Pool<Postgres>,
    owner_id: Option<i64>,
) -> Result<ImageSummary, AppError> {
    Ok(sqlx::query_as(
        "SELECT COUNT(*) AS total,
                COALESCE(SUM(size_bytes), 0)::bigint AS total_bytes,
                COUNT(*) FILTER (WHERE status = 'active') AS active,
                COUNT(*) FILTER (WHERE status = 'unused') AS unused,
                COALESCE(SUM(size_bytes) FILTER (WHERE status = 'unused'), 0)::bigint AS unused_bytes
         FROM images
         WHERE ($1::bigint IS NULL OR owner_id = $1)",
    )
    .bind(owner_id)
    .fetch_one(pool)
    .await?)
}

/// 資料隔離用：取某圖片的擁有者 id；不存在回 NotFound。
pub async fn get_owner(pool: &Pool<Postgres>, id: i32) -> Result<Option<i64>, AppError> {
    let row: Option<(Option<i64>,)> = sqlx::query_as("SELECT owner_id FROM images WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await?;
    row.map(|(owner,)| owner)
        .ok_or_else(|| RequestError::NotFound.into())
}

pub struct NewImage<'a> {
    pub storage_key: &'a str,
    pub url: &'a str,
    pub owner_id: Option<i64>,
    pub width: i32,
    pub height: i32,
    pub blur_data_url: Option<&'a str>,
    pub size_bytes: i64,
}

pub async fn insert_image(
    pool: &Pool<Postgres>,
    image: NewImage<'_>,
) -> Result<ImageRecord, AppError> {
    Ok(sqlx::query_as(&format!(
        "INSERT INTO images (storage_key, url, owner_id, width, height, blur_data_url, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING {RECORD_COLUMNS}"
    ))
    .bind(image.storage_key)
    .bind(image.url)
    .bind(image.owner_id)
    .bind(image.width)
    .bind(image.height)
    .bind(image.blur_data_url)
    .bind(image.size_bytes)
    .fetch_one(pool)
    .await?)
}

pub async fn get_images_by_urls(
    pool: &Pool<Postgres>,
    urls: &[String],
) -> Result<Vec<ImageRecord>, AppError> {
    Ok(sqlx::query_as(&format!(
        "SELECT {RECORD_COLUMNS} FROM images WHERE url = ANY($1)"
    ))
    .bind(urls)
    .fetch_all(pool)
    .await?)
}

/// 有版位資訊的圖片（寬高為 NULL 的列不含），供 blog 內文的模糊預覽。
pub async fn get_placeholders_by_urls(
    pool: &Pool<Postgres>,
    urls: &[String],
) -> Result<Vec<UrlPlaceholder>, AppError> {
    Ok(sqlx::query_as(
        "SELECT url, width, height, blur_data_url FROM images
         WHERE url = ANY($1) AND width IS NOT NULL AND height IS NOT NULL",
    )
    .bind(urls)
    .fetch_all(pool)
    .await?)
}

pub async fn mark_images_active_by_urls_in_tx(
    conn: &mut PgConnection,
    urls: &[String],
) -> Result<(), AppError> {
    sqlx::query("UPDATE images SET status = 'active' WHERE url = ANY($1)")
        .bind(urls)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

pub async fn mark_images_unused_by_ids_in_tx(
    conn: &mut PgConnection,
    ids: &[i32],
) -> Result<(), AppError> {
    sqlx::query("UPDATE images SET status = 'unused' WHERE id = ANY($1)")
        .bind(ids)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

pub async fn delete_image_by_id(pool: &Pool<Postgres>, id: i32) -> Result<String, AppError> {
    let (storage_key,): (String,) =
        sqlx::query_as("DELETE FROM images WHERE id = $1 RETURNING storage_key")
            .bind(id)
            .fetch_optional(pool)
            .await?
            .ok_or(RequestError::NotFound)?;
    Ok(storage_key)
}

pub async fn take_old_unused_images(pool: &Pool<Postgres>) -> Result<Vec<ImageRecord>, AppError> {
    Ok(sqlx::query_as(&format!(
        "DELETE FROM images WHERE status = 'unused' AND created_at < NOW() - INTERVAL '1 hour'
         RETURNING {RECORD_COLUMNS}"
    ))
    .fetch_all(pool)
    .await?)
}
