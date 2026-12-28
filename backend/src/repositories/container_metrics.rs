use crate::errors::AppError;
use crate::structs::container_metrics::ContainerMetric;
use sqlx::{Pool, Postgres};

/// 每個容器最多 288 點，桶寬是巡檢間隔（5 分鐘）的整數倍：不是倍數的話，有的桶兩筆、有的桶一筆。
/// 比 `system_metrics` 的 720 點少，因為一次要回六個容器。
fn bucket_seconds(hours: i64) -> i64 {
    const TARGET_POINTS: i64 = 288;
    const SAMPLE_SECONDS: i64 = 300;

    let raw = hours * 3600 / TARGET_POINTS;
    (raw + SAMPLE_SECONDS - 1) / SAMPLE_SECONDS * SAMPLE_SECONDS
}

/// 近 N 小時各容器的用量，依時間由舊到新。桶內取 max，理由同 `system_metrics::get_recent`。
pub async fn get_recent(
    pool: &Pool<Postgres>,
    hours: i64,
) -> Result<Vec<ContainerMetric>, AppError> {
    Ok(sqlx::query_as::<_, ContainerMetric>(
        r#"SELECT name,
                  date_bin(make_interval(secs => $2::int), created_at, timestamptz 'epoch') AS created_at,
                  max(cpu_pct) AS cpu_pct,
                  max(mem_mb) AS mem_mb,
                  max(mem_limit_mb) AS mem_limit_mb,
                  max(swap_mb) AS swap_mb,
                  max(io_read_mb) AS io_read_mb,
                  max(io_write_mb) AS io_write_mb,
                  max(restart_count) AS restart_count
           FROM container_metrics
           WHERE created_at >= now() - make_interval(hours => $1::int)
           -- 用序號：別名 created_at 與來源欄位同名，寫名稱等於沒分桶
           GROUP BY 1, 2
           ORDER BY 2, 1"#,
    )
    .bind(hours)
    .bind(bucket_seconds(hours))
    .fetch_all(pool)
    .await?)
}

/// 刪除 `created_at` 早於 N 天前的列（保留期政策在 service 層），回傳刪除筆數
pub async fn delete_older_than(pool: &Pool<Postgres>, days: i32) -> Result<u64, AppError> {
    let r = sqlx::query(
        "DELETE FROM container_metrics WHERE created_at < now() - make_interval(days => $1)",
    )
    .bind(days)
    .execute(pool)
    .await?;
    Ok(r.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::bucket_seconds;

    #[test]
    fn buckets_are_whole_sampling_intervals() {
        for hours in 1..=168 {
            let secs = bucket_seconds(hours);
            assert!(secs >= 300 && secs % 300 == 0, "hours={hours} secs={secs}");
            assert!(hours * 3600 / secs <= 288, "hours={hours} secs={secs}");
        }
        assert_eq!(bucket_seconds(24), 300);
        assert_eq!(bucket_seconds(168), 2100);
    }
}
