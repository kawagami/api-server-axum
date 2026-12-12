use crate::{services::system_metrics, state::AppState};

/// 每分鐘採集一筆 VPS 系統指標寫入 system_metrics（CPU 基準的處理見 `services::system_metrics::record`）
pub async fn run(state: AppState) {
    if let Err(e) = system_metrics::record(&state).await {
        tracing::error!("collect_system_metrics failed: {e:?}");
    }
}
