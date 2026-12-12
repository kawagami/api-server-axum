use crate::{services::gov_tenders, state::AppState};

/// 每日：依追蹤關鍵字抓政府採購網標案公告、寄新標案通知（流程見 `services::gov_tenders::sync_and_notify`）
pub async fn run(state: AppState) {
    super::run_with_retries(
        "fetch_gov_tenders",
        3,
        std::time::Duration::from_secs(1800),
        || gov_tenders::sync_and_notify(&state),
    )
    .await;
}
