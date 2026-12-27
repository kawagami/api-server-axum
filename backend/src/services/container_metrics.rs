//! 各容器用量。寫入者是主機上的 `deploy/scripts/patrol.py`（直接寫 PG），這裡只讀與清理。

use crate::errors::AppError;
use crate::repositories::container_metrics as repo;
use crate::structs::container_metrics::ContainerMetric;
use sqlx::{Pool, Postgres};

/// hours 的 clamp 在 route 做
pub async fn recent(pool: &Pool<Postgres>, hours: i64) -> Result<Vec<ContainerMetric>, AppError> {
    repo::get_recent(pool, hours).await
}

/// `container_metrics` 保留天數，與 `system_metrics` 一致才對得起來看
const RETENTION_DAYS: i32 = 90;

/// 清掉逾保留期的資料（每日 `CleanupObservability`），回傳刪除筆數
pub async fn purge_expired(pool: &Pool<Postgres>) -> Result<u64, AppError> {
    repo::delete_older_than(pool, RETENTION_DAYS).await
}
