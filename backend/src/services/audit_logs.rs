use crate::{
    errors::AppError,
    repositories::audit_logs,
    structs::{audit_logs::{AuditLog, AuditLogQuery}, pagination::Paginated},
};
use sqlx::{Pool, Postgres};
use tokio::sync::mpsc;

pub use crate::repositories::audit_logs::AuditEntry;

/// 稽核批次寫入器（啟動時 spawn 一個）。攢批的節奏走 `batch_writer`，與
/// `logging::log_writer` 共用同一份迴圈與常數。
///
/// 為什麼不在 middleware 裡直接 INSERT：audit 掛在 `with_auth` 內層、**不分讀寫**，
/// 每個 `/admin/*` 請求都會產生一筆。原本的寫法是每請求 spawn 一個 task 各自 INSERT，
/// 於是尖峰時稽核寫入會跟真正的查詢搶那 20 條 PG 連線，而稽核完全不需要即時可見。
pub async fn audit_writer(rx: mpsc::Receiver<AuditEntry>, pool: Pool<Postgres>) {
    crate::batch_writer::run(
        rx,
        move |batch| {
            let pool = pool.clone();
            async move { flush(&pool, batch).await }
        },
        // 稽核沒有「丟棄數匯總」這種與資料無關的週期性工作
        || {},
    )
    .await
}

async fn flush(pool: &Pool<Postgres>, buf: Vec<AuditEntry>) {
    // 寫失敗就是這批稽核紀錄遺失，必須留痕（DbLogLayer 會把這則 ERROR 落進 logs 表）
    if let Err(e) = audit_logs::insert_batch(pool, &buf).await {
        tracing::error!("audit_writer 寫入 {} 筆失敗: {:?}", buf.len(), e);
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn get_audit_logs(
    pool: &Pool<Postgres>,
    filter: &AuditLogQuery,
    limit: i64,
    offset: i64,
) -> Result<Paginated<AuditLog>, AppError> {
    // count 與 list 併發跑：序列 await 是白吃一倍延遲（範本同 services/logs.rs）
    let (data, total) = tokio::try_join!(
        audit_logs::get_audit_logs(pool, filter, limit, offset),
        audit_logs::count_audit_logs(pool, filter),
    )?;

    Ok(Paginated::new(data, total))
}

/// `admin_audit_logs` 保留天數。刻意比 logs（14）/ system_metrics（90）長 —— 那是
/// 「誰做了什麼」的問責軌跡，回溯需求本來就比日誌久。
///
/// 為什麼要有上限：audit middleware 對 **admin 不分讀寫、GET 也記**（member 那側只記非 GET），
/// 任何 admin 唯讀查詢（含 `scripts/kawa-logs` 那個帳號）都會累積筆數，而這張表原本是全站唯一
/// 沒有上限的觀測表。2026-08-03 導入時實測 7228 筆 / 最舊 83 天，是純未來防護。
const RETENTION_DAYS: i32 = 180;

/// 清掉逾保留期的稽核紀錄（每日 `CleanupObservability`），回傳刪除筆數
pub async fn purge_expired(pool: &Pool<Postgres>) -> Result<u64, AppError> {
    audit_logs::delete_older_than(pool, RETENTION_DAYS).await
}
