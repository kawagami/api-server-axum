use crate::{
    errors::{AppError, RequestError},
    repositories::redis::get_redis_conn,
    state::AppState,
};
use axum::{
    body::Body,
    extract::{connect_info::ConnectInfo, Request, State},
    middleware::Next,
    response::Response,
};
use std::{net::SocketAddr, sync::LazyLock};

const TOOLS_MAX_REQUESTS: i64 = 20;
// 登入爆破防護：每次失敗都燒一次 bcrypt（~百毫秒 CPU），限流門檻收緊
const AUTH_MAX_REQUESTS: i64 = 5;
// passkey 登入獨立額度：Conditional UI 每次載入登入頁就打一發 begin，不與密碼登入互搶；
// 且簽章驗證無 bcrypt CPU 面、無爆破意義，可放寬
const WEBAUTHN_MAX_REQUESTS: i64 = 10;
// 訪客留言:公開未認證的寫入端點,收緊防灌水(正常人一次就送完)
const MESSAGES_MAX_REQUESTS: i64 = 5;
// blog 留言:同為公開寫入,獨立 bucket 不與訪客留言互搶(討論串可能連續發幾則)
const COMMENTS_MAX_REQUESTS: i64 = 10;
const WINDOW_SECS: i64 = 60;

/// 原子：INCR + 首次設 TTL 一次完成，避免 incr 成功 expire 失敗導致 key 無 TTL 永久封鎖。
/// static：`Script::new` 會算一次 SHA1，每請求重建是白算（invoke 走 EVALSHA，未載入才退回 EVAL）。
static INCR_WITH_TTL: LazyLock<redis::Script> = LazyLock::new(|| {
    redis::Script::new(
        "local c = redis.call('INCR', KEYS[1]) \
         if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end \
         return c",
    )
});

pub async fn tools_rate_limit(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response<Body>, AppError> {
    rate_limit(state, req, next, "tools", TOOLS_MAX_REQUESTS).await
}

pub async fn auth_rate_limit(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response<Body>, AppError> {
    rate_limit(state, req, next, "auth", AUTH_MAX_REQUESTS).await
}

pub async fn webauthn_rate_limit(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response<Body>, AppError> {
    rate_limit(state, req, next, "webauthn", WEBAUTHN_MAX_REQUESTS).await
}

pub async fn messages_rate_limit(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response<Body>, AppError> {
    rate_limit(state, req, next, "messages", MESSAGES_MAX_REQUESTS).await
}

pub async fn comments_rate_limit(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response<Body>, AppError> {
    rate_limit(state, req, next, "comments", COMMENTS_MAX_REQUESTS).await
}

async fn rate_limit(
    state: AppState,
    req: Request,
    next: Next,
    scope: &str,
    max_requests: i64,
) -> Result<Response<Body>, AppError> {
    let socket_ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0.ip());

    // 只有確定流量經 Cloudflare（TRUST_CF_HEADER=true）才信任 header，否則 header 可偽造繞過 rate limit
    let ip =
        crate::utils::net::client_ip(state.get_config().trust_cf_header, req.headers(), socket_ip);

    let key = format!("rate_limit:{}:{}", scope, crate::utils::net::limit_key(&ip));
    let mut conn = get_redis_conn(state.get_redis_pool()).await?;

    let count: i64 = INCR_WITH_TTL
        .key(&key)
        .arg(WINDOW_SECS)
        .invoke_async(&mut *conn)
        .await?;
    // 一定要在 `next.run` 之前還連線：留著的話整個 handler（登入含 bcrypt）期間都佔著一條，
    // 而 handler 自己還要再借一條 —— 併發數達到池子大小就全體互等到逾時。
    drop(conn);

    if count > max_requests {
        // 限流被觸發是安全訊號，不是普通 4xx：`auth` 桶（5 req/60s）打爆＝有人在試密碼，
        // `messages` / `comments` 打爆＝灌水。errors.rs 對 RequestError 只記 debug（不落地），
        // 所以這一則必須自己記，否則爆破防護會完全靜默 —— 只有 429 回給對方，我方零紀錄。
        // 只在「剛超過」那一刻記一筆：持續打的話後續請求同樣被擋，但不需要每筆都寫一列。
        if count == max_requests + 1 {
            tracing::warn!(
                "rate limit 觸發：scope={} ip={} 已達 {}/{}s 上限",
                scope,
                ip,
                max_requests,
                WINDOW_SECS
            );
        }
        // 走 AppError 而不是自組 JSON：全站錯誤形狀只有 errors.rs 那一種
        // （帶 code / message / details? / request_id），這裡曾是唯一的破口。
        return Err(RequestError::TooManyRequests("請求過於頻繁，請稍後再試".to_string()).into());
    }

    Ok(next.run(req).await)
}
