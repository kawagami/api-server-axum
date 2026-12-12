use crate::{services::stocks, state::AppState};

/// 每分鐘消費一筆到期的 pending stock_change（流程與失敗分類見 `services::stocks::consume_one_pending_change`）
pub async fn run(state: AppState) {
    stocks::consume_one_pending_change(&state).await;
}
