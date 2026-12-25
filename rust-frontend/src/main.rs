//! 全站前端：公開頁、部落格、會員頁與後台都由這支程式送出，資料來自 backend 的 API。架構見 README。

mod admin;
mod api;
mod blogs;
mod changelog;
mod highlight;
mod i18n;
mod image;
mod markdown;
mod member;
mod page;
mod pages;
mod shell;

use api::Api;
use axum::extract::State;
use axum::http::{header, HeaderValue};
use axum::response::IntoResponse;
use axum::{routing::get, Router};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::Arc;

const THEME_JS: &str = include_str!("theme.js");
const ICON: &str = include_str!("../../frontend/app/icon.svg");
const BEEP: &[u8] = include_bytes!("../../frontend/public/beep.mp3");
const SHARE_IMAGE: &[u8] = include_bytes!("../static/opengraph-image.png");

struct App {
    api: Api,
    asset_version: String,
    ws_url: String,
    /// 瀏覽器直接連的 API 網址（後台影片播放）
    api_public_url: String,
    /// 試驗站不進搜尋引擎
    noindex: bool,
    bundle: shell::Bundle,
    csp: HeaderValue,
    /// `/changelog` 的來源；`None` = 不開這頁
    github_repo: Option<String>,
    changelog: changelog::Cached,
    thumbnails: image::Thumbnails,
}
type Shared = State<Arc<App>>;

fn is_uuid(s: &str) -> bool {
    s.len() == 36
        && s.char_indices().all(|(i, c)| {
            if [8, 13, 18, 23].contains(&i) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

fn asset(content_type: &'static str, body: impl IntoResponse) -> impl IntoResponse {
    (
        [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, "public, max-age=31536000, immutable"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        body,
    )
}

/// 網址固定、內容可能會換的檔案：快取一天就好
fn file(content_type: &'static str, body: &'static [u8]) -> impl IntoResponse {
    let mut res = asset(content_type, body).into_response();
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=86400"));
    res
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let env = |k: &str, default: &str| std::env::var(k).unwrap_or_else(|_| default.to_string());
    let mut hasher = DefaultHasher::new();
    THEME_JS.hash(&mut hasher);
    let api_url = env("API_URL", "http://127.0.0.1:3000");
    let api_public_url = env("API_PUBLIC_URL", &api_url);
    let ws_url = env("WS_URL", "");
    let app = Arc::new(App {
        api: Api::new(api_url),
        asset_version: format!("{:x}", hasher.finish()),
        csp: App::csp(&ws_url, &api_public_url),
        ws_url,
        api_public_url,
        noindex: env("NOINDEX", "") == "1",
        bundle: shell::Bundle::load(),
        github_repo: Some(env("GITHUB_REPO", changelog::DEFAULT_REPO)).filter(|r| !r.is_empty()),
        changelog: changelog::Cached::default(),
        thumbnails: image::Thumbnails::default(),
    });
    let router = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/theme.js", get(|| async { asset("text/javascript; charset=utf-8", THEME_JS) }))
        .route("/icon.svg", get(|| async { file("image/svg+xml", ICON.as_bytes()) }))
        .route("/beep.mp3", get(|| async { file("audio/mpeg", BEEP) }))
        .route("/opengraph-image", get(|| async { file("image/png", SHARE_IMAGE) }))
        .route("/robots.txt", get(pages::robots))
        .route("/sitemap.xml", get(pages::sitemap))
        .route("/assets/{*path}", get(shell::asset_file))
        .route("/image/{width}/{*path}", get(image::thumbnail))
        .route("/api/changelog", get(changelog::changelog))
        .route("/api/auth/{provider}", get(member::oauth_start))
        .route("/auth/callback/{provider}", get(member::oauth_callback))
        .route("/{locale}/blogs", get(blogs::list))
        .route("/{locale}/blogs/{id}", get(blogs::article))
        .route("/{locale}/blogs/author/{name}", get(blogs::author))
        .merge(admin::routes())
        .fallback(pages::public)
        .with_state(app);
    let addr = env("LISTEN", "127.0.0.1:8090");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|e| panic!("無法監聽 {addr}: {e}"));
    println!("listening on http://{addr}");
    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown())
        .await
        .expect("server 結束異常");
}

async fn shutdown() {
    let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("註冊 SIGTERM 失敗");
    tokio::select! {
        _ = term.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}
