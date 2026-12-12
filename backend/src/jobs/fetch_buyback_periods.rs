use crate::{services::stocks, state::AppState};

pub async fn run(state: AppState) {
    // 補上重試：這是每日一次的外部抓取，性質與 fetch_stock_day_all / fetch_gov_tenders 相同。
    // TWSE 抽風一次就整天沒有新的庫藏股資料，而 10 分鐘後 SyncBuybackToPending 會拿舊資料跑。
    super::run_with_retries(
        "fetch_buyback_periods",
        3,
        std::time::Duration::from_secs(3600),
        || stocks::fetch_buyback_periods(&state),
    )
    .await;

    // 無條件呼叫：抓取失敗時是 no-op，上一輪插入成功但通知失敗的情況這裡還能補寄
    stocks::notify_new_future_buybacks(&state).await;
}
