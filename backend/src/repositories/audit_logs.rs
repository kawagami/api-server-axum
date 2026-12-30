use crate::errors::AppError;
use crate::structs::audit_logs::{AuditActorType, AuditLog, AuditLogQuery};
use sqlx::{Pool, Postgres};

/// 待寫入的一筆稽核紀錄（由 audit middleware 產生，經 channel 交給批次寫入器）。
pub struct AuditEntry {
    pub actor_type: AuditActorType,
    /// admin 是顯示名（`users.name`）；member 是 `member#{id}` ——
    /// member 的名字要多打一次 DB 才拿得到，而稽核不值得在請求路徑上加一次查詢。
    pub actor: String,
    pub method: String,
    pub path: String,
    pub query: Option<String>,
    pub status_code: i16,
    pub request_id: Option<String>,
}

/// 批次寫入。與 `logging.rs::flush` 同形狀（UNNEST 一次 INSERT）：
/// 每請求一個 INSERT 會在流量尖峰時跟正常查詢搶那 20 條連線，而稽核不需要即時可見。
pub async fn insert_batch(pool: &Pool<Postgres>, entries: &[AuditEntry]) -> Result<(), AppError> {
    let actor_types: Vec<AuditActorType> = entries.iter().map(|e| e.actor_type).collect();
    let actors: Vec<&str> = entries.iter().map(|e| e.actor.as_str()).collect();
    let methods: Vec<&str> = entries.iter().map(|e| e.method.as_str()).collect();
    let paths: Vec<&str> = entries.iter().map(|e| e.path.as_str()).collect();
    let queries: Vec<Option<&str>> = entries.iter().map(|e| e.query.as_deref()).collect();
    let status_codes: Vec<i16> = entries.iter().map(|e| e.status_code).collect();
    let request_ids: Vec<Option<&str>> = entries.iter().map(|e| e.request_id.as_deref()).collect();

    sqlx::query(
        "INSERT INTO admin_audit_logs (actor_type, actor, method, path, query, status_code, request_id)
         SELECT actor_type, actor, method, path, query, status_code, request_id
         FROM UNNEST($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::smallint[], $7::text[])
              AS t(actor_type, actor, method, path, query, status_code, request_id)",
    )
    .bind(&actor_types)
    .bind(&actors)
    .bind(&methods)
    .bind(&paths)
    .bind(&queries)
    .bind(&status_codes)
    .bind(&request_ids)
    .execute(pool)
    .await?;

    Ok(())
}

/// list 與 count 共用的 WHERE —— 兩邊漂移會讓 total 與實際筆數對不上
const AUDIT_FILTER: &str = "($1::text IS NULL OR actor = $1)
             AND ($2::text IS NULL OR method = $2)
             AND ($3::text IS NULL OR path ILIKE '%' || $3 || '%')
             AND ($4::timestamptz IS NULL OR created_at >= $4)
             AND ($5::timestamptz IS NULL OR created_at <= $5)
             AND ($6::text IS NULL OR actor_type = $6)
             AND (NOT $7::bool
                  OR (method NOT IN ('GET', 'HEAD') AND path <> '/admin/auth/refresh'))";

pub async fn get_audit_logs(
    pool: &Pool<Postgres>,
    filter: &AuditLogQuery,
    limit: i64,
    offset: i64,
) -> Result<Vec<AuditLog>, AppError> {
    Ok(sqlx::query_as::<_, AuditLog>(&format!(
        "SELECT id, actor_type, actor, method, path, query, status_code, request_id, created_at
         FROM admin_audit_logs
         WHERE {AUDIT_FILTER}
         ORDER BY created_at DESC
         LIMIT $8 OFFSET $9"
    ))
    .bind(&filter.actor)
    .bind(&filter.method)
    .bind(&filter.path)
    .bind(filter.from)
    .bind(filter.to)
    .bind(&filter.actor_type)
    .bind(filter.writes_only)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?)
}

pub async fn count_audit_logs(
    pool: &Pool<Postgres>,
    filter: &AuditLogQuery,
) -> Result<i64, AppError> {
    let (total,): (i64,) = sqlx::query_as(&format!(
        "SELECT COUNT(*) FROM admin_audit_logs WHERE {AUDIT_FILTER}"
    ))
    .bind(&filter.actor)
    .bind(&filter.method)
    .bind(&filter.path)
    .bind(filter.from)
    .bind(filter.to)
    .bind(&filter.actor_type)
    .bind(filter.writes_only)
    .fetch_one(pool)
    .await?;

    Ok(total)
}

/// 刪除 `created_at` 早於 N 天前的列（保留期政策在 service 層），回傳刪除筆數
pub async fn delete_older_than(pool: &Pool<Postgres>, days: i32) -> Result<u64, AppError> {
    let r = sqlx::query(
        "DELETE FROM admin_audit_logs WHERE created_at < now() - make_interval(days => $1)",
    )
    .bind(days)
    .execute(pool)
    .await?;
    Ok(r.rows_affected())
}
