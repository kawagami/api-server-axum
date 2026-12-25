//! 會員登入狀態、自動續期、OAuth 登入。對應 Next.js 版的 `proxy.ts`（會員部分）與 `app/auth/callback`。

use crate::api::Forward;
use crate::pages::preferred_locale;
use crate::shell::{cookie, private};
use crate::{admin, App, Shared};
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{Redirect, Response};
use axum::Json;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

const ACCESS: &str = "access_token";
const REFRESH: &str = "refresh_token";
/// 效期對齊 backend `services/oauth.rs`
const ACCESS_MAX_AGE: u32 = 60 * 60;
const REFRESH_MAX_AGE: u32 = 60 * 60 * 24 * 30;
/// 離過期不到這麼久就先續，免得頁面抓資料抓到一半過期
const LEEWAY_SECS: i64 = 60;
const REFRESH_TIMEOUT: Duration = Duration::from_secs(5);
/// backend 換 token 時還要再打登入商兩三次，給久一點
const EXCHANGE_TIMEOUT: Duration = Duration::from_secs(30);
/// 路徑會拿這個值組網址，只收認得的
const PROVIDERS: [&str; 3] = ["google", "github", "line"];

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    refresh_token: String,
}

#[derive(Default)]
pub struct Member {
    pub id: Option<String>,
    pub token: Option<String>,
    set_cookies: Vec<HeaderValue>,
}

impl Member {
    /// 續期拿到的新 token 要寫回瀏覽器
    pub fn write_cookies(&self, res: &mut Response) {
        for c in &self.set_cookies {
            res.headers_mut().append(header::SET_COOKIE, c.clone());
        }
    }
}

fn set_cookie(name: &str, value: &str, max_age: u32) -> Option<HeaderValue> {
    HeaderValue::from_str(&format!(
        "{name}={value}; Path=/; Max-Age={max_age}; HttpOnly; Secure; SameSite=Lax"
    ))
    .ok()
}

fn token_cookies(t: &Tokens) -> Vec<HeaderValue> {
    [
        (ACCESS, &t.access_token, ACCESS_MAX_AGE),
        (REFRESH, &t.refresh_token, REFRESH_MAX_AGE),
    ]
    .into_iter()
    .filter_map(|(n, v, age)| set_cookie(n, v, age))
    .collect()
}

/// token 被 backend 拒絕時清掉：留著的話登入頁會以為已登入、又把人送回會員頁，來回跳
pub fn drop_access(res: &mut Response) {
    res.headers_mut().extend(set_cookie(ACCESS, "", 0).map(|c| (header::SET_COOKIE, c)));
}

#[derive(Deserialize)]
struct Claims {
    #[serde(default)]
    role: String,
    #[serde(default)]
    sub: String,
    exp: i64,
}

/// 只讀內容、不驗簽章：這裡只用來決定畫面長怎樣，資料一律由 backend 驗過才給
fn claims(token: &str) -> Option<Claims> {
    let body = URL_SAFE_NO_PAD.decode(token.split('.').nth(1)?).ok()?;
    serde_json::from_slice(&body).ok()
}

fn member_id(token: &str, leeway: i64) -> Option<String> {
    let c = claims(token)?;
    let ok =
        c.role == "member" && c.exp - Utc::now().timestamp() > leeway && !c.sub.is_empty() && c.sub.bytes().all(|b| b.is_ascii_digit());
    ok.then_some(c.sub)
}

impl App {
    /// 這個請求的會員身分。access_token 沒了或快過期、手上還有 refresh_token 時順便換新的。
    /// 換失敗不刪 refresh_token：同時續期的另一個請求可能剛寫下新的
    pub async fn member(&self, headers: &HeaderMap) -> Member {
        let access = cookie(headers, ACCESS);
        if let Some((id, token)) = access.and_then(|t| Some((member_id(t, LEEWAY_SECS)?, t))) {
            return Member {
                id: Some(id),
                token: Some(token.to_string()),
                set_cookies: Vec::new(),
            };
        }
        let refresh = cookie(headers, REFRESH).filter(|t| claims(t).is_some_and(|c| c.exp > Utc::now().timestamp()));
        if let Some(tokens) = match refresh {
            Some(r) => self.refresh(headers, r).await,
            None => None,
        } {
            return Member {
                id: member_id(&tokens.access_token, 0),
                set_cookies: token_cookies(&tokens),
                token: Some(tokens.access_token),
            };
        }
        // 續不了但還沒真的過期：先用著
        match access.and_then(|t| Some((member_id(t, 0)?, t))) {
            Some((id, token)) => Member {
                id: Some(id),
                token: Some(token.to_string()),
                set_cookies: Vec::new(),
            },
            None => Member::default(),
        }
    }

    async fn refresh(&self, headers: &HeaderMap, token: &str) -> Option<Tokens> {
        let body = json!({ "refresh_token": token }).to_string().into_bytes();
        let res = self
            .api
            .forward(Forward::post("/oauth/refresh", headers, body), REFRESH_TIMEOUT)
            .await?
            .ok()?;
        if !res.status().is_success() {
            return None;
        }
        res.json().await.ok()
    }
}

#[derive(Deserialize)]
pub struct StartQuery {
    redirect: Option<String>,
}

/// 取得登入商的授權網址。state 綁在這個瀏覽器上：callback 比對不符就不換 token，
/// 不然別人可以把「他的」授權結果塞給受害者，讓受害者登入成攻擊者的帳號
pub async fn oauth_start(State(app): Shared, Path(provider): Path<String>, Query(q): Query<StartQuery>, headers: HeaderMap) -> Response {
    if !PROVIDERS.contains(&provider.as_str()) {
        return private((StatusCode::NOT_FOUND, Json(json!({ "error": "unknown provider" }))));
    }
    let path = format!("/oauth/{provider}");
    let request = Forward {
        method: Method::GET,
        ..Forward::post(&path, &headers, Vec::new())
    };
    let failed = |status: StatusCode| private((status, Json(json!({ "error": "failed to get auth url" }))));
    let res = match app.api.forward(request, admin::TIMEOUT).await {
        Some(Ok(res)) if res.status().is_success() => res,
        Some(Ok(res)) => return failed(res.status()),
        _ => return failed(StatusCode::BAD_GATEWAY),
    };
    let data: Value = res.json().await.unwrap_or_default();
    let state = data["url"]
        .as_str()
        .and_then(|u| reqwest::Url::parse(u).ok())
        .and_then(|u| u.query_pairs().find(|(k, _)| k == "state").map(|(_, v)| v.into_owned()));
    let mut res = private(Json(data));
    let dest = q.redirect.as_deref().map(|r| admin::safe_redirect(Some(r), ""));
    let cookies = [
        state.and_then(|s| set_cookie("oauth_state", &s, 300)),
        dest.filter(|d| !d.is_empty())
            .and_then(|d| set_cookie("post_login_redirect", &d, 600)),
    ];
    for c in cookies.into_iter().flatten() {
        res.headers_mut().append(header::SET_COOKIE, c);
    }
    res
}

#[derive(Deserialize)]
pub struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub async fn oauth_callback(
    State(app): Shared,
    Path(provider): Path<String>,
    Query(q): Query<CallbackQuery>,
    headers: HeaderMap,
) -> Response {
    let locale = preferred_locale(&headers);
    let done = |to: &str, cookies: Vec<HeaderValue>| {
        let mut res = private(Redirect::temporary(to));
        let used = ["oauth_state", "post_login_redirect"]
            .into_iter()
            .filter_map(|n| set_cookie(n, "", 0));
        for c in cookies.into_iter().chain(used) {
            res.headers_mut().append(header::SET_COOKIE, c);
        }
        res
    };
    let fail = |reason: &str| done(&format!("/{}/login?error={reason}", locale.code()), Vec::new());

    if !PROVIDERS.contains(&provider.as_str()) {
        return fail("oauth_failed");
    }
    let (Some(code), Some(state), None) = (q.code, q.state, q.error) else {
        return fail("oauth_denied");
    };
    if cookie(&headers, "oauth_state") != Some(state.as_str()) {
        return fail("oauth_denied");
    }
    let path = format!("/oauth/{provider}/exchange");
    let body = json!({ "code": code, "state": state }).to_string().into_bytes();
    let tokens = match app.api.forward(Forward::post(&path, &headers, body), EXCHANGE_TIMEOUT).await {
        Some(Ok(res)) if res.status().is_success() => res.json::<Tokens>().await.map_err(|e| e.to_string()),
        Some(Ok(res)) => Err(res.status().to_string()),
        Some(Err(e)) => Err(e.to_string()),
        None => Err("網址不合法".to_string()),
    };
    match tokens {
        Ok(t) => {
            let dest = admin::safe_redirect(cookie(&headers, "post_login_redirect"), &format!("/{}", locale.code()));
            done(&dest, token_cookies(&t))
        }
        Err(e) => {
            eprintln!("oauth {provider} exchange 失敗: {e}");
            fail("oauth_failed")
        }
    }
}

pub fn cleared() -> impl IntoIterator<Item = HeaderValue> {
    [admin::SESSION, ACCESS, REFRESH].into_iter().filter_map(|n| set_cookie(n, "", 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(claims: Value) -> String {
        format!("h.{}.s", URL_SAFE_NO_PAD.encode(claims.to_string()))
    }

    #[test]
    fn only_live_member_tokens_count() {
        let soon = Utc::now().timestamp() + 30;
        let later = soon + 3600;
        assert_eq!(
            member_id(&token(json!({ "role": "member", "sub": "7", "exp": later })), 60).as_deref(),
            Some("7")
        );
        for bad in [
            json!({ "role": "member", "sub": "7", "exp": soon }),
            json!({ "role": "admin", "sub": "7", "exp": later }),
            json!({ "sub": "7", "exp": later }),
            json!({ "role": "member", "sub": "x7", "exp": later }),
            json!({ "role": "member", "exp": later }),
        ] {
            assert_eq!(member_id(&token(bad.clone()), 60), None, "{bad}");
        }
        assert_eq!(member_id("not-a-token", 0), None);
    }

    #[test]
    fn cookie_values_cannot_break_out() {
        assert!(set_cookie("x", "a\r\nSet-Cookie: b=c", 1).is_none());
    }
}
