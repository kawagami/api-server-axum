use crate::{state::AppState, structs::jobs::AppJob};
use std::sync::Arc;
use tokio_cron_scheduler::{Job as CronJob, JobScheduler};

pub async fn initialize_scheduler(state: AppState) {
    let scheduler = JobScheduler::new()
        .await
        .expect("failed to create scheduler");

    // 清單的單一來源在 AppJob::ALL，這裡不另抄一份（漏抄會靜默不執行）
    for job in AppJob::ALL {
        add_job(&scheduler, state.clone(), job).await;
    }

    scheduler.start().await.expect("failed to start scheduler");
}

async fn add_job(scheduler: &JobScheduler, state: AppState, job: &'static AppJob) {
    let expr = job.cron_expression().to_string();
    // 防重疊：上一輪還沒跑完就跳過本輪
    let running = Arc::new(tokio::sync::Mutex::new(()));

    let cron_job = match CronJob::new_async(expr.as_str(), move |_uuid, _l| {
        let state = state.clone();
        let running = running.clone();
        Box::pin(async move {
            // instance 級功能開關：每次觸發時檢查，設定熱更新即時生效
            if let Some(feature) = job.feature() {
                if !state.get_settings().feature_enabled(feature) {
                    tracing::debug!(
                        "job {} skipped: feature {} disabled",
                        job.name(),
                        feature.as_str()
                    );
                    return;
                }
            }
            let Ok(_guard) = running.try_lock() else {
                tracing::warn!("job {} still running, skip this tick", job.name());
                return;
            };
            // 包一層 spawn 只為了接住 panic：tokio-cron-scheduler 不 join handle，
            // job panic 就只剩 runtime 預設 hook 印的那行 stderr，不進 tracing，
            // 而生產 image 無 shell、debug 全靠 log —— 等於靜默消失。
            // 預設 hook 那行仍會印（帶檔名行號），與這裡的 log 互補。
            if let Err(e) = tokio::spawn(job.run(state)).await {
                if e.is_panic() {
                    let payload = e.into_panic();
                    let msg = payload
                        .downcast_ref::<&str>()
                        .copied()
                        .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
                        .unwrap_or("<non-string panic payload>");
                    tracing::error!("job {} panicked: {}", job.name(), msg);
                }
            }
        })
    }) {
        Ok(j) => j,
        Err(e) => {
            tracing::error!("failed to create job ({}): {:?}", expr, e);
            return;
        }
    };

    if let Err(e) = scheduler.add(cron_job).await {
        tracing::error!("failed to add job ({}): {:?}", expr, e);
    }
}
