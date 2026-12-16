pub mod aggregate_visitors;
pub mod cleanup_expired_torrents;
pub mod cleanup_observability;
pub mod cleanup_unused_images;
pub mod collect_system_metrics;
pub mod fetch_gov_tenders;

pub(super) async fn run_with_retries<F, Fut, E>(
    label: &str,
    max_attempts: u32,
    retry_delay: std::time::Duration,
    mut make_future: F,
) where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = Result<(), E>>,
    // Debug 不用 Display：`AppError` 的 Display 只有分類與摘要，sqlx / redis 的原因與
    // 上游回應開頭（`UpstreamError` 的 source）只有 `{:?}` 印得出來
    E: std::fmt::Debug,
{
    for attempt in 1..=max_attempts {
        match make_future().await {
            Ok(_) => {
                tracing::info!("{} success", label);
                return;
            }
            Err(e) => {
                if attempt < max_attempts {
                    tracing::warn!(
                        "{} fail (attempt {}/{}): {:?}, retry in {:?}",
                        label,
                        attempt,
                        max_attempts,
                        e,
                        retry_delay
                    );
                    tokio::time::sleep(retry_delay).await;
                } else {
                    tracing::error!(
                        "{} fail (attempt {}/{}): {:?}",
                        label,
                        attempt,
                        max_attempts,
                        e
                    );
                }
            }
        }
    }
}
