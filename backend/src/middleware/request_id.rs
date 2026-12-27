use axum::{extract::Request, http::HeaderValue, middleware::Next, response::Response};
use uuid::Uuid;

/// request 專屬追蹤 id。放進 request extensions 供 TraceLayer 的 span 讀取，
/// 同時透過 task-local 讓 `AppError::into_response` 能塞進錯誤 body。
#[derive(Clone)]
pub struct RequestId(pub String);

tokio::task_local! {
    static REQUEST_ID: String;
}

/// 取得目前 request 的 id（僅在 `request_id` middleware 的 scope 內有值）。
pub fn current_request_id() -> Option<String> {
    REQUEST_ID.try_with(|id| id.clone()).ok()
}

const HEADER: &str = "x-request-id";

/// 上游帶入的 id 能不能沿用。這個 header 誰都能送，而值會寫進 `logs` / `admin_audit_logs`
/// 並進 btree 索引：索引列上限約 2.7KB，超長值會讓**整批** INSERT 失敗、同批的紀錄一起消失。
fn is_acceptable(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// 產生（或沿用上游帶入的，格式須過 [`is_acceptable`]）request id，寫進 extensions + task-local + response header。
/// 掛在最外層：後續的 TraceLayer span 與所有 handler log 都會帶上此 id，錯誤可回溯。
pub async fn request_id(mut req: Request, next: Next) -> Response {
    let id = req
        .headers()
        .get(HEADER)
        .and_then(|v| v.to_str().ok())
        .filter(|s| is_acceptable(s))
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    req.extensions_mut().insert(RequestId(id.clone()));

    let header_value = HeaderValue::from_str(&id).ok();
    let mut res = REQUEST_ID.scope(id, next.run(req)).await;

    if let Some(value) = header_value {
        res.headers_mut().insert(HEADER, value);
    }
    res
}

#[cfg(test)]
mod tests {
    use super::is_acceptable;

    #[test]
    fn accepts_uuid_and_short_tokens() {
        assert!(is_acceptable("0b9d3c1e-6a52-4a39-9b1f-2f3f6f0c7a11"));
        assert!(is_acceptable("trace_42"));
        assert!(is_acceptable(&"a".repeat(64)));
    }

    #[test]
    fn rejects_empty_oversized_and_odd_characters() {
        assert!(!is_acceptable(""));
        assert!(!is_acceptable(&"a".repeat(65)));
        assert!(!is_acceptable("a b"));
        assert!(!is_acceptable("a/b"));
        assert!(!is_acceptable("編號"));
    }
}
