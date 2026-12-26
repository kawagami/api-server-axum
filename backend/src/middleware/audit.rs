use crate::{
    repositories::audit_logs::AuditEntry,
    state::AppState,
    structs::{audit_logs::AuditActorType, auth::AuthenticatedUser, members::AuthenticatedMember},
};
use axum::{
    body::Body,
    extract::{OriginalUri, Request, State},
    http::Method,
    middleware::Next,
    response::Response,
};

pub async fn audit_log(State(state): State<AppState>, req: Request, next: Next) -> Response<Body> {
    // auth middleware（外層）已驗證並塞入身分，直接讀，不重複 decode JWT。
    // 同一個 middleware 服務兩種入口：`with_auth`（admin）與 `with_member_auth`（member）。
    // admin 的 actor 欄存顯示名（name）；member 沒有現成的名字（`authorize_member`
    // 只 decode JWT、不查 DB），存 `member#{id}` —— 為了稽核在請求路徑上多打一次 DB 不划算。
    let actor = req
        .extensions()
        .get::<AuthenticatedUser>()
        .map(|u| (AuditActorType::Admin, u.name.clone()))
        .or_else(|| {
            req.extensions()
                .get::<AuthenticatedMember>()
                .map(|m| (AuditActorType::Member, format!("member#{}", m.member_id)))
        });

    let method = req.method().to_string();
    // audit 掛在 nest 內層，req.uri() 前綴已被剝掉；用 OriginalUri 取完整原始路徑
    let uri = req
        .extensions()
        .get::<OriginalUri>()
        .map(|o| &o.0)
        .unwrap_or_else(|| req.uri());
    let path = uri.path().to_string();
    let skip = actor
        .as_ref()
        .is_some_and(|(actor_type, _)| should_skip(*actor_type, req.method(), &path));
    let query = uri.query().map(ToString::to_string);
    // 必須在這裡取：request_id 是 task-local，一旦離開請求的 task（例如 spawn）就讀不到。
    let request_id = crate::middleware::request_id::current_request_id();

    let response = next.run(req).await;

    if let Some((actor_type, actor)) = actor.filter(|_| !skip) {
        let entry = AuditEntry {
            actor_type,
            actor,
            method,
            path,
            query,
            status_code: response.status().as_u16() as i16,
            request_id,
        };
        // 交給 `services::audit_logs::audit_writer` 批次寫入：請求路徑上不碰 DB。
        if let Err(e) = state.get_audit_tx().try_send(entry) {
            match e {
                // 佇列滿 = 寫入器追不上尖峰。刻意只記 debug：這條路徑上每丟一筆就記一則
                // WARN 的話，等於用「寫進 logs 表」來反應「DB 已經跟不上」。
                tokio::sync::mpsc::error::TrySendError::Full(_) => {
                    tracing::debug!("audit 佇列已滿，丟棄一筆稽核紀錄");
                }
                // 寫入器已死 —— 這是 bug，之後所有稽核都會靜默消失，必須看得到
                tokio::sync::mpsc::error::TrySendError::Closed(_) => {
                    tracing::error!("audit 寫入器已關閉，稽核紀錄不再落地");
                }
            }
        }
    }

    response
}

/// 不寫稽核的請求。
///
/// - member 只記寫入：會員讀自己的資料是常態，全記等於用 180 天保留期的稽核表存瀏覽軌跡。
/// - admin 不分讀寫 —— 那邊「誰查了會員個資」本身就是要稽核的事 —— **唯一例外是 `GET /admin/auth/me`**：
///   開後台（web-server）與每次換頁（瀏覽器）都會打它確認 session，不是使用者的操作；
///   記了會佔掉近半數稽核筆數，真正的操作被洗到翻不到。
fn should_skip(actor_type: AuditActorType, method: &Method, path: &str) -> bool {
    let is_read = method == Method::GET || method == Method::HEAD;
    is_read && (actor_type == AuditActorType::Member || path == "/admin/auth/me")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn member_reads_are_skipped_writes_are_kept() {
        assert!(should_skip(
            AuditActorType::Member,
            &Method::GET,
            "/member/food_log/summary"
        ));
        assert!(!should_skip(
            AuditActorType::Member,
            &Method::POST,
            "/member/food_log/entries"
        ));
    }

    #[test]
    fn admin_reads_are_kept_except_session_check() {
        assert!(!should_skip(
            AuditActorType::Admin,
            &Method::GET,
            "/admin/members"
        ));
        assert!(should_skip(
            AuditActorType::Admin,
            &Method::GET,
            "/admin/auth/me"
        ));
        assert!(should_skip(
            AuditActorType::Admin,
            &Method::HEAD,
            "/admin/auth/me"
        ));
        // 只放過讀取：同路徑將來若有寫入方法仍要記
        assert!(!should_skip(
            AuditActorType::Admin,
            &Method::PUT,
            "/admin/auth/me"
        ));
        assert!(!should_skip(
            AuditActorType::Admin,
            &Method::GET,
            "/admin/auth/me/extra"
        ));
    }
}
