use crate::{services::stocks, state::AppState};

pub async fn run(state: AppState) {
    match stocks::sync_buyback_to_pending(state.get_pool()).await {
        Ok(n) => tracing::info!("sync_buyback_to_pending inserted {} rows", n),
        Err(e) => tracing::error!("sync_buyback_to_pending fail: {:?}", e),
    }
}
