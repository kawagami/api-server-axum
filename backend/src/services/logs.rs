use crate::{
    errors::AppError,
    repositories::logs as logs_repo,
    structs::{
        logs::{Log, LogQuery},
        pagination::Paginated,
    },
};
use sqlx::{Pool, Postgres};

pub async fn get_logs(
    pool: &Pool<Postgres>,
    filter: &LogQuery,
    limit: i64,
    offset: i64,
) -> Result<Paginated<Log>, AppError> {
    // count 與 list 併發跑：序列 await 是白吃一倍延遲（範本同 services/blogs.rs）
    let (data, total) = tokio::try_join!(
        logs_repo::get_logs(pool, filter, limit, offset),
        logs_repo::count_logs(pool, filter),
    )?;

    Ok(Paginated::new(data, total))
}

pub async fn logs_by_request(
    pool: &Pool<Postgres>,
    request_id: &str,
) -> Result<Vec<Log>, AppError> {
    logs_repo::logs_by_request(pool, request_id).await
}

/// `logs` 保留天數。預設只落 WARN 以上（`log_db_level`），量本就不大
const RETENTION_DAYS: i32 = 14;

/// 清掉逾保留期的日誌（每日 `CleanupObservability`），回傳刪除筆數
pub async fn purge_expired(pool: &Pool<Postgres>) -> Result<u64, AppError> {
    logs_repo::delete_older_than(pool, RETENTION_DAYS).await
}
