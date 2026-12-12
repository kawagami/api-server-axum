use crate::{services::stocks, state::AppState};

/// 每分鐘補一筆缺起始日收盤價的庫藏股期間（一次一筆避免 TWSE 限流）
pub async fn run(state: AppState) {
    stocks::backfill_one_start_price(&state).await;
}
