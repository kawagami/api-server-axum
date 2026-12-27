//! 後台登入與轉送 backend（前後台共用）。
//!
//! 後台登入、瀏覽器打 backend 的轉送與白名單。
//! token 只放 httpOnly cookie，任何回應都不會把它交給瀏覽器端的 JavaScript。

use crate::api::Forward;
use crate::member::{self, Member};
use crate::shell::{cookie, private, Document};
use crate::{is_uuid, App, Shared};
use axum::body::{Body, Bytes, HttpBody};
use axum::extract::{DefaultBodyLimit, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::response::Response;
use axum::routing::{any, get, post};
use axum::{Json, Router};
use maud::html;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

pub const SESSION: &str = "session";
/// 對齊後端 admin JWT 的效期
const SESSION_MAX_AGE: u32 = 60 * 60;
pub const TIMEOUT: Duration = Duration::from_secs(30);
/// 只決定「已登入開登入頁」要不要導走，逾時就照常顯示登入頁
const LOGIN_CHECK_TIMEOUT: Duration = Duration::from_millis(1500);
/// 登入、Passkey：只有幾 KB
const MAX_LOGIN_BODY: usize = 64 * 1024;
/// 一般請求，對齊 backend 的預設
const MAX_BODY: usize = 2 * 1024 * 1024;
/// 圖片上傳、文章存檔，對齊 backend 與 nginx 的上傳上限。backend 有新的大檔端點時要加進 `max_body`
const MAX_UPLOAD: usize = 10 * 1024 * 1024;

/// 瀏覽器可以帶著後台身分打到的 backend 路徑（`/admin/` 之後，含底下各層）。
/// 會回 token 的端點（登入、續期）不在內：那些由下面的專用路由處理，token 不能回到瀏覽器
const ADMIN_PATHS: [&str; 22] = [
    "audit_logs",
    "auth/change_password",
    "auth/me",
    "auth/passkeys",
    "blog_comments",
    "blogs",
    "games",
    "gov_tenders",
    "images",
    "logs",
    "members",
    "messages",
    "metrics",
    "permissions",
    "roles",
    "settings",
    "stats",
    "torrents",
    "users",
    "vocab",
    "ws/connections",
    "ws/messages",
];

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/admin/login", get(login_page))
        .route("/admin", get(admin_page))
        .route("/admin/{*path}", get(admin_page))
        .route("/api/auth/login", post(login))
        .route("/api/auth/passkey/login/begin", post(passkey_begin))
        .route("/api/auth/passkey/login/finish", post(passkey_finish))
        .route("/api/auth/refresh", post(refresh))
        .route("/api/auth/ws-ticket", post(ws_ticket))
        .route("/api/auth/logout", post(logout))
        .route("/api/backend/{*path}", any(proxy))
        .layer(DefaultBodyLimit::max(MAX_LOGIN_BODY)) // `proxy` 自己讀內容，不受這個限制
}

// ── 小工具 ──────────────────────────────────────────────────────────────────

fn text<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name)?.to_str().ok()
}

/// 跨站請求防護。`SameSite=Lax` 擋不住同一個主網域下的其他子網域，所以會改資料的請求都要過這關
/// （擋別的網站替使用者送出請求）
fn same_origin(headers: &HeaderMap) -> bool {
    if let Some(site) = headers.get("sec-fetch-site") {
        return site == "same-origin";
    }
    // 不送 Sec-Fetch-Site 的舊瀏覽器：看 Origin
    match (text(headers, "origin"), text(headers, "host")) {
        // 正式站的 nginx 把 Host 固定成內網名稱（deploy/nginx/conf.d/kawa.homes.conf），所以也認本站網址
        (Some(origin), Some(host)) => {
            origin == crate::page::MAIN_SITE || origin.split_once("://").is_some_and(|(_, o)| o.eq_ignore_ascii_case(host))
        }
        _ => false,
    }
}

fn error(status: StatusCode, message: &str) -> Response {
    private((status, Json(json!({ "error": message }))))
}

fn forbidden() -> Response {
    error(StatusCode::FORBIDDEN, "不接受跨站請求")
}

fn redirect(to: &str) -> Response {
    private(axum::response::Redirect::temporary(to))
}

/// 站內路徑才收，防止登入後被帶去別的網站。用瀏覽器同一套網址規則解析，
/// `//外站`、`/\\外站`、夾 tab 或換行的寫法都會露出真正的主機名
pub fn safe_redirect(raw: Option<&str>, fallback: &str) -> String {
    let base = reqwest::Url::parse("http://site.invalid").expect("固定字串");
    raw.filter(|r| r.starts_with('/'))
        .and_then(|r| base.join(r).ok())
        .filter(|u| u.origin() == base.origin() && !u.path().starts_with("//"))
        .map_or_else(|| fallback.to_string(), |u| u.as_str()[base.as_str().len() - 1..].to_string())
}

fn after_login(raw: Option<&str>) -> String {
    let to = safe_redirect(raw, "/admin");
    if to.starts_with("/admin/login") {
        "/admin".into()
    } else {
        to
    }
}

/// 登入頁網址，登入後回到 `back`
pub fn login_url(login: &str, back: &Uri) -> String {
    let mut url = reqwest::Url::parse("http://site.invalid").expect("固定字串");
    url.query_pairs_mut()
        .append_pair("redirect", back.path_and_query().map_or("/", |p| p.as_str()));
    format!("{login}?{}", url.query().unwrap_or_default())
}

fn session_cookie(token: &str) -> Option<HeaderValue> {
    HeaderValue::from_str(&format!(
        "{SESSION}={token}; Path=/; Max-Age={SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Lax"
    ))
    .ok()
}

impl App {
    async fn call(&self, headers: &HeaderMap, path: &str, token: Option<&str>, body: Bytes) -> Result<reqwest::Response, Response> {
        let request = Forward {
            token,
            ..Forward::post(path, headers, body.into())
        };
        match self.api.forward(request, TIMEOUT).await {
            Some(Ok(res)) => Ok(res),
            Some(Err(e)) => {
                eprintln!("upstream error: POST {path}: {e}");
                Err(error(StatusCode::BAD_GATEWAY, "伺服器暫時無法連線，請稍後再試"))
            }
            None => Err(error(StatusCode::NOT_FOUND, "找不到")),
        }
    }

    /// 目前登入的管理員。後端會查 session 有沒有被撤銷，所以這裡不另外驗 JWT 簽章
    async fn me(&self, headers: &HeaderMap, timeout: Duration) -> Me {
        let Some(token) = cookie(headers, SESSION) else {
            return Me::LoggedOut;
        };
        let request = Forward {
            method: Method::GET,
            token: Some(token),
            ..Forward::post("/admin/auth/me", headers, Vec::new())
        };
        match self.api.forward(request, timeout).await {
            Some(Ok(res)) if res.status() == StatusCode::UNAUTHORIZED => Me::LoggedOut,
            Some(Ok(res)) if res.status().is_success() => res.json().await.map_or(Me::Unknown, Me::Admin),
            _ => Me::Unknown,
        }
    }

    async fn admin_shell(&self, path: &str, status: StatusCode, headers: &HeaderMap, me: Option<Value>) -> Response {
        let document = Document {
            path,
            status,
            lang: "zh-TW",
            head: html! { title { "後台" } },
            body: html! { noscript { p class="p-8 text-center" { "後台需要開啟 JavaScript" } } },
            me,
            not_found: status == StatusCode::NOT_FOUND,
            index: false,
        };
        self.document(headers, &Member::default(), document).await
    }
}

enum Me {
    Admin(Value),
    LoggedOut,
    /// 後端沒回應
    Unknown,
}

// ── 頁面 ────────────────────────────────────────────────────────────────────

async fn admin_page(State(app): Shared, uri: Uri, headers: HeaderMap) -> Response {
    let path = uri.path();
    match app.me(&headers, TIMEOUT).await {
        Me::LoggedOut => redirect(&login_url("/admin/login", &uri)),
        Me::Admin(me) => {
            let status = if app.bundle.has_admin_page(path) {
                StatusCode::OK
            } else {
                StatusCode::NOT_FOUND
            };
            app.admin_shell(path, status, &headers, Some(me)).await
        }
        // 照樣送外殼：前端會再試一次，失敗就顯示「頁面載入失敗」與重試鈕
        Me::Unknown => app.admin_shell(path, StatusCode::BAD_GATEWAY, &headers, None).await,
    }
}

#[derive(Deserialize)]
struct LoginQuery {
    redirect: Option<String>,
}

async fn login_page(State(app): Shared, Query(q): Query<LoginQuery>, headers: HeaderMap) -> Response {
    // 要真的問過後端：只看 cookie 在不在的話，被撤銷的 session 會在登入頁與後台之間無限互跳
    if let Me::Admin(_) = app.me(&headers, LOGIN_CHECK_TIMEOUT).await {
        return redirect(&after_login(q.redirect.as_deref()));
    }
    app.admin_shell("/admin/login", StatusCode::OK, &headers, None).await
}

// ── 登入相關 ────────────────────────────────────────────────────────────────

/// 登入成功：把 token 收進 cookie，回應裡不帶
async fn start_session(res: reqwest::Response) -> Response {
    #[derive(Deserialize)]
    struct Tokens {
        access_token: String,
    }
    let value = res.json::<Tokens>().await.ok().and_then(|t| session_cookie(&t.access_token));
    let Some(value) = value else {
        return error(StatusCode::BAD_GATEWAY, "伺服器回應格式不對");
    };
    let mut res = private(Json(json!({ "ok": true })));
    res.headers_mut().append(header::SET_COOKIE, value);
    res
}

async fn login_failure(res: reqwest::Response, unauthorized: &str) -> Response {
    match res.status().as_u16() {
        401 | 403 | 404 => error(StatusCode::UNAUTHORIZED, unauthorized),
        // 登入頁靠這個狀態碼重拿一輪挑戰
        410 => error(StatusCode::GONE, "Passkey 驗證逾時，請再試一次"),
        // 限流要照實說，不然看不出是「試太多次」
        429 => {
            let body: Value = res.json().await.unwrap_or_default();
            error(
                StatusCode::TOO_MANY_REQUESTS,
                body["message"].as_str().unwrap_or("嘗試次數過多，請稍後再試"),
            )
        }
        400 | 422 => error(StatusCode::BAD_REQUEST, "請求格式錯誤"),
        s => error(StatusCode::INTERNAL_SERVER_ERROR, &format!("伺服器錯誤 ({s})")),
    }
}

async fn sign_in(app: &App, headers: &HeaderMap, path: &str, body: Bytes, unauthorized: &str) -> Response {
    if !same_origin(headers) {
        return forbidden();
    }
    match app.call(headers, path, None, body).await {
        Ok(res) if res.status().is_success() => start_session(res).await,
        Ok(res) => login_failure(res, unauthorized).await,
        Err(e) => e,
    }
}

async fn login(State(app): Shared, headers: HeaderMap, body: Bytes) -> Response {
    sign_in(&app, &headers, "/admin/auth", body, "帳號或密碼錯誤").await
}

async fn passkey_finish(State(app): Shared, headers: HeaderMap, body: Bytes) -> Response {
    sign_in(&app, &headers, "/admin/auth/passkeys/login/finish", body, "Passkey 驗證失敗").await
}

async fn passkey_begin(State(app): Shared, headers: HeaderMap) -> Response {
    if !same_origin(&headers) {
        return forbidden();
    }
    match app.call(&headers, "/admin/auth/passkeys/login/begin", None, Bytes::new()).await {
        Ok(res) if res.status().is_success() => relay(res).await,
        Ok(res) => login_failure(res, "Passkey 驗證失敗").await,
        Err(e) => e,
    }
}

async fn refresh(State(app): Shared, headers: HeaderMap) -> Response {
    if !same_origin(&headers) {
        return forbidden();
    }
    let Some(token) = cookie(&headers, SESSION) else {
        return error(StatusCode::UNAUTHORIZED, "Missing session");
    };
    match app.call(&headers, "/admin/auth/refresh", Some(token), Bytes::new()).await {
        Ok(res) if res.status().is_success() => start_session(res).await,
        Ok(res) => error(res.status(), "Refresh failed"),
        Err(e) => e,
    }
}

/// 換 30 秒一次性的 WebSocket 連線票，token 不進網址
async fn ws_ticket(State(app): Shared, headers: HeaderMap) -> Response {
    if !same_origin(&headers) {
        return forbidden();
    }
    let Some(token) = cookie(&headers, SESSION) else {
        return error(StatusCode::UNAUTHORIZED, "Missing session");
    };
    match app.call(&headers, "/admin/ws/ticket", Some(token), Bytes::new()).await {
        // 沒有 ws:read 權限：匿名連線即可，不算錯誤
        Ok(res) if res.status() == StatusCode::FORBIDDEN => private(Json(json!({ "ticket": null }))),
        Ok(res) if res.status().is_success() => relay(res).await,
        Ok(res) => error(res.status(), "Ticket failed"),
        Err(e) => e,
    }
}

async fn logout(headers: HeaderMap) -> Response {
    if !same_origin(&headers) {
        return forbidden();
    }
    let mut res = private(StatusCode::NO_CONTENT);
    for c in member::cleared() {
        res.headers_mut().append(header::SET_COOKIE, c);
    }
    res
}

// ── 轉送 backend ────────────────────────────────────────────────────────────

/// 只帶回狀態碼、內容類型與內容，backend 的其他標頭不外流
async fn relay(res: reqwest::Response) -> Response {
    let status = res.status();
    let kind = res.headers().get(header::CONTENT_TYPE).cloned();
    match res.bytes().await {
        Ok(body) => {
            let mut out = private((status, body));
            match kind {
                Some(k) => out.headers_mut().insert(header::CONTENT_TYPE, k),
                None => out.headers_mut().remove(header::CONTENT_TYPE),
            };
            out
        }
        Err(e) => {
            eprintln!("upstream error: 讀回應失敗: {e}");
            error(StatusCode::BAD_GATEWAY, "伺服器回應中斷")
        }
    }
}

fn is_under(path: &str, root: &str) -> bool {
    path.strip_prefix(root).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// 轉送時帶誰的身分
#[derive(Clone, Copy, PartialEq, Debug)]
enum As {
    Admin,
    /// 沒登入也能用，登入了就帶上（單字闖關、留言）；真的需要登入的由 backend 回 401
    Member,
    Public,
}

/// 哪些路徑可以從瀏覽器打到 backend。其餘一律不轉送
fn who(method: &Method, path: &str) -> Option<As> {
    if let Some(rest) = path.strip_prefix("/admin/") {
        let ok = ADMIN_PATHS.iter().any(|root| is_under(rest, root)) && !is_under(rest, "auth/passkeys/login");
        return ok.then_some(As::Admin);
    }
    if path.starts_with("/member/") {
        return Some(As::Member);
    }
    let parts: Vec<_> = path.split('/').skip(1).collect();
    match (method.as_str(), parts.as_slice()) {
        ("GET" | "POST", ["blogs", id, "comments"]) if is_uuid(id) => Some(As::Member),
        ("GET", ["settings", "public"] | ["blogs"] | ["blogs", "tags"] | ["blogs", "tags", "counts"]) => Some(As::Public),
        ("GET", ["blogs", id]) if is_uuid(id) => Some(As::Public),
        ("POST", ["messages"] | ["tools", "convert_text"]) => Some(As::Public),
        _ => None,
    }
}

fn max_body(path: &str) -> usize {
    if is_under(path, "/admin/images") || is_under(path, "/admin/blogs") {
        MAX_UPLOAD
    } else {
        MAX_BODY
    }
}

/// 整份讀進記憶體，超過上限回 `None`。超過之後照樣收完、只是不留：
/// 沒收完就回應會斷線，對方可能看不到我們回的狀態碼（上傳到一半發現登入過期就不會導去登入頁）
async fn read_body(mut body: Body, limit: usize) -> Option<Vec<u8>> {
    let mut kept = Vec::new();
    let mut fits = true;
    while let Some(frame) = std::future::poll_fn(|cx| std::pin::Pin::new(&mut body).poll_frame(cx)).await {
        let Ok(data) = frame.ok()?.into_data() else { continue };
        fits = fits && kept.len() + data.len() <= limit;
        if fits {
            kept.extend_from_slice(&data);
        } else {
            kept = Vec::new();
        }
    }
    fits.then_some(kept)
}

/// 不轉送：內容收完丟掉再回應（理由見 `read_body`）
async fn refuse(body: Body, res: Response) -> Response {
    read_body(body, 0).await;
    res
}

async fn proxy(State(app): Shared, method: Method, uri: Uri, headers: HeaderMap, body: Body) -> Response {
    // 先決定要不要轉送，才把內容留進記憶體：整個容器只有 320 MB，匿名請求不能白占
    let path = uri.path().strip_prefix("/api/backend").unwrap_or_default();
    let Some(who) = who(&method, path) else {
        return refuse(body, error(StatusCode::NOT_FOUND, "找不到")).await;
    };
    let writes = method != Method::GET;
    if writes && !same_origin(&headers) {
        return refuse(body, forbidden()).await;
    }
    let member = if who == As::Member {
        app.member(&headers).await
    } else {
        Member::default()
    };
    let token = match who {
        As::Admin => cookie(&headers, SESSION),
        As::Member => member.token.as_deref(),
        As::Public => None,
    };
    if who == As::Admin && token.is_none() {
        return refuse(body, error(StatusCode::UNAUTHORIZED, "Missing session")).await;
    }
    let Some(body) = read_body(body, max_body(path)).await else {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "內容太大");
    };
    let request = Forward {
        method,
        path,
        query: uri.query(),
        token,
        client_ip: text(&headers, "cf-connecting-ip"),
        content_type: text(&headers, "content-type"),
        body,
    };
    let sent = app.api.forward(request, TIMEOUT).await;
    if writes {
        // 逾時也清：後端可能已經寫進去了
        for (changed, cached) in [("/admin/blogs", "/blogs"), ("/admin/settings", "/settings")] {
            if is_under(path, changed) {
                app.api.forget(cached);
            }
        }
    }
    let mut res = match sent {
        Some(Ok(res)) => {
            let rejected = res.status() == StatusCode::UNAUTHORIZED;
            let mut res = relay(res).await;
            if who == As::Member && rejected {
                member::drop_access(&mut res);
                return res;
            }
            res
        }
        Some(Err(e)) => {
            eprintln!("upstream error: {path}: {e}");
            error(StatusCode::BAD_GATEWAY, "伺服器暫時無法連線")
        }
        None => return error(StatusCode::NOT_FOUND, "找不到"),
    };
    member.write_cookies(&mut res);
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        pairs.iter().map(|(k, v)| (k.parse().unwrap(), v.parse().unwrap())).collect()
    }

    #[test]
    fn login_redirect_stays_on_site() {
        for bad in [
            "//evil.example/x",
            "https://evil.example/x",
            "/\\evil.example",
            "/\t/evil.example",
            "/\n/evil.example",
            "/.//evil.example",
            "/admin/login",
            "/x/../admin/login?a=1",
            "",
            "admin",
        ] {
            assert_eq!(after_login(Some(bad)), "/admin", "{bad:?}");
        }
        assert_eq!(after_login(None), "/admin");
        assert_eq!(after_login(Some("/admin/vocab?language=ja")), "/admin/vocab?language=ja");
        assert_eq!(after_login(Some("/admin/blogs?q=貓")), "/admin/blogs?q=%E8%B2%93");
    }

    #[test]
    fn cross_site_writes_are_rejected() {
        let host = ("host", "kawa.homes");
        assert!(same_origin(&headers(&[host, ("sec-fetch-site", "same-origin")])));
        assert!(same_origin(&headers(&[host, ("origin", "https://kawa.homes")])));
        // 同一個主網域的其他子網域也不行
        assert!(!same_origin(&headers(&[
            host,
            ("sec-fetch-site", "same-site"),
            ("origin", "https://kawa.homes")
        ])));
        assert!(!same_origin(&headers(&[host, ("origin", "https://media.kawa.homes")])));
        // 經過 nginx 時 Host 是內網名稱
        let inner = ("host", "web-server:3000");
        assert!(same_origin(&headers(&[inner, ("origin", "https://kawa.homes")])));
        assert!(!same_origin(&headers(&[inner, ("origin", "https://media.kawa.homes")])));
        assert!(!same_origin(&headers(&[host, ("origin", "null")])));
        assert!(!same_origin(&headers(&[host])));
    }

    #[test]
    fn token_endpoints_are_never_forwarded() {
        for path in [
            "/admin/auth",
            "/admin/auth/refresh",
            "/admin/auth/passkeys/login/begin",
            "/admin/auth/passkeys/login/finish",
            "/admin/ws/ticket",
            "/admin/blogsx",
            "/admin",
            "/oauth/refresh",
            "/oauth/google",
            "/ws",
            "",
        ] {
            for m in [Method::GET, Method::POST] {
                assert_eq!(who(&m, path), None, "{m} {path}");
            }
        }
        let comments = "/blogs/11111111-1111-4111-8111-111111111111/comments";
        assert_eq!(who(&Method::PUT, "/admin/blogs/x"), Some(As::Admin));
        assert_eq!(who(&Method::POST, "/member/vocab/runs"), Some(As::Member));
        assert_eq!(who(&Method::POST, comments), Some(As::Member));
        assert_eq!(who(&Method::DELETE, comments), None);
        assert_eq!(who(&Method::GET, "/settings/public"), Some(As::Public));
        assert_eq!(who(&Method::POST, "/settings/public"), None);
    }

    #[test]
    fn reads_the_right_cookie() {
        let h = headers(&[("cookie", "xsession=a; session=tok; theme=dark")]);
        assert_eq!(cookie(&h, "session"), Some("tok"));
        assert_eq!(cookie(&headers(&[("cookie", "session=")]), "session"), None);
    }

    #[tokio::test]
    async fn body_is_dropped_once_over_the_limit() {
        assert_eq!(read_body(Body::from("12345"), 5).await.as_deref(), Some(&b"12345"[..]));
        assert_eq!(read_body(Body::from("123456"), 5).await, None);
        assert_eq!(read_body(Body::empty(), 0).await.as_deref(), Some(&b""[..]));
    }

    #[test]
    fn only_uploads_may_be_large() {
        for path in ["/admin/images", "/admin/blogs/x"] {
            assert_eq!(max_body(path), MAX_UPLOAD, "{path}");
        }
        for path in ["/admin/imagesx", "/admin/settings", "/messages", "/member/vocab/runs"] {
            assert_eq!(max_body(path), MAX_BODY, "{path}");
        }
    }

    /// `/admin/blogs/../users` 過得了前綴檢查，要靠網址正規化前後比對擋下
    #[tokio::test]
    async fn path_tricks_are_not_sent() {
        let api = crate::api::Api::new("http://127.0.0.1:1".into());
        for path in [
            "/admin/blogs/../users",
            "/admin/blogs/%2e%2e/users",
            "/admin/blogs/.%2E/users",
            "/admin/blogs/\\..\\users",
        ] {
            let headers = HeaderMap::new();
            let request = Forward::post(path, &headers, Vec::new());
            assert!(api.forward(request, Duration::from_secs(1)).await.is_none(), "{path}");
        }
    }
}
