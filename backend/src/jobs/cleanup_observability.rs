use crate::{
    services::{audit_logs, container_metrics, logs, system_metrics},
    state::AppState,
};

/// 每日清理觀測資料，避免在小磁碟上無限成長。保留期在各 service 的 `RETENTION_DAYS`：
/// logs 14 天、system_metrics 與 container_metrics 90 天、admin_audit_logs 180 天（為什麼稽核最長見 `services::audit_logs`）。
pub async fn run(state: AppState) {
    let pool = state.get_pool();

    match logs::purge_expired(pool).await {
        Ok(n) => tracing::info!("cleanup_observability: logs deleted {n}"),
        Err(e) => tracing::error!("cleanup_observability: logs delete failed: {e:?}"),
    }
    match system_metrics::purge_expired(pool).await {
        Ok(n) => tracing::info!("cleanup_observability: metrics deleted {n}"),
        Err(e) => tracing::error!("cleanup_observability: metrics delete failed: {e:?}"),
    }
    match container_metrics::purge_expired(pool).await {
        Ok(n) => tracing::info!("cleanup_observability: container metrics deleted {n}"),
        Err(e) => {
            tracing::error!("cleanup_observability: container metrics delete failed: {e:?}")
        }
    }
    match audit_logs::purge_expired(pool).await {
        Ok(n) => tracing::info!("cleanup_observability: audit deleted {n}"),
        Err(e) => tracing::error!("cleanup_observability: audit delete failed: {e:?}"),
    }
}
