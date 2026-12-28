use crate::errors::{AppError, RequestError};
use crate::structs::images::{ImageRecord, ImageStatus, ImageSummary, UrlPlaceholder};
use crate::structs::pagination::Paginated;
use sqlx::{PgConnection, Pool, Postgres};

const RECORD_COLUMNS: &str =
    "id, storage_key, url, status, width, height, blur_data_url, size_bytes";

/// `list` 內 data 與 total 兩個查詢共用的篩選條件（$1..$2）。**兩邊 bind 順序必須一致**。
const LIST_FILTER: &str = "($1::text IS NULL OR status = $1)
           AND ($2::bigint IS NULL OR owner_id = $2)";

/// 沒有任何文章（任一語系）的內容提到這張圖。單篇的存檔／刪文只看得到自己的引用，
/// 同一張圖可能被別篇用著，所以標 unused 與真正刪除前都要過這一關。
const NOT_REFERENCED: &str =
    "NOT EXISTS (SELECT 1 FROM blog_contents c WHERE strpos(c.markdown, images.url) > 0)";

/// `owner_id = None` → 不過濾（super_admin 看全部）；`Some(id)` → 只列該擁有者。
pub async fn list(
    pool: &Pool<Postgres>,
    status: Option<ImageStatus>,
    owner_id: Option<i64>,
    limit: i64,
    offset: i64,
) -> Result<Paginated<ImageRecord>, AppError> {
    let data_sql = format!(
        "SELECT {RECORD_COLUMNS} FROM images
         WHERE {LIST_FILTER}
         ORDER BY id DESC LIMIT $3 OFFSET $4"
    );
    let count_sql = format!("SELECT COUNT(*) FROM images WHERE {LIST_FILTER}");

    let (data, total) = tokio::try_join!(
        sqlx::query_as(&data_sql)
            .bind(status)
            .bind(owner_id)
            .bind(limit)
            .bind(offset)
            .fetch_all(pool),
        sqlx::query_scalar(&count_sql)
            .bind(status)
            .bind(owner_id)
            .fetch_one(pool),
    )?;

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

/// 有版位資訊的圖片（寬高為 NULL 的列不含），供 blog 內文與列表封面的模糊預覽。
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

/// 標成 unused，並從現在起算寬限期（`updated_at`）。**必須在文章內容寫完／刪完之後呼叫**
/// （同一個 transaction），`NOT_REFERENCED` 看的是當下的內容。
pub async fn mark_images_unused_by_urls_in_tx(
    conn: &mut PgConnection,
    urls: &[String],
) -> Result<(), AppError> {
    sqlx::query(&format!(
        "UPDATE images SET status = 'unused', updated_at = NOW()
         WHERE url = ANY($1) AND {NOT_REFERENCED}"
    ))
    .bind(urls)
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

/// 取出（並刪掉）該清理的圖：變成 unused 滿 7 天、且沒有文章在用。
///
/// 寬限從 `updated_at`（上傳或被標 unused 的時間）起算，不是上傳時間 —— 後者會讓舊圖一移除
/// 就在下個整點被刪。7 天是留給「圖傳了、文章還在瀏覽器草稿裡」與誤刪後反悔。
pub async fn take_old_unused_images(pool: &Pool<Postgres>) -> Result<Vec<ImageRecord>, AppError> {
    Ok(sqlx::query_as(&format!(
        "DELETE FROM images
         WHERE status = 'unused' AND updated_at < NOW() - INTERVAL '7 days' AND {NOT_REFERENCED}
         RETURNING {RECORD_COLUMNS}"
    ))
    .fetch_all(pool)
    .await?)
}
