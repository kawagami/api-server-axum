//! React 頁面共用的 HTML 外殼與打包產物。`web-ui/runtime/boot.ts` 讀這裡放進 `data-boot` 的資料。

use crate::api::Settings;
use crate::member::Member;
use crate::{admin, App};
use axum::extract::Path;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use include_dir::{include_dir, Dir};
use maud::{html, Html, DOCTYPE};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

/// `build-web.sh` 的產物
pub static DIST: Dir = include_dir!("$CARGO_MANIFEST_DIR/static/web");

/// Vite 打包結果（檔名帶雜湊，從 manifest 查）
pub struct Bundle {
    script: String,
    styles: Vec<String>,
    /// 每一頁都要的檔案
    base: Vec<String>,
    /// 外框的翻譯檔（key 是語系）
    messages: HashMap<String, Vec<String>>,
    /// 固定網址排在有參數的前面
    pages: Vec<Page>,
}

struct Page {
    /// `/admin/blogs/[id]` → `["admin", "blogs", "[id]"]`
    segments: Vec<String>,
    files: Vec<String>,
    /// 這一頁另外要的翻譯檔（key 是語系）
    messages: HashMap<String, Vec<String>>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Chunk {
    file: String,
    css: Vec<String>,
    imports: Vec<String>,
    is_entry: bool,
}

/// 這些檔案與它們會用到的全部檔案（不含 `skip`）
fn closure(chunks: &HashMap<String, Chunk>, from: Vec<&str>, skip: &[String]) -> Vec<String> {
    let mut queue = from;
    let mut seen = HashSet::new();
    let mut files = Vec::new();
    while let Some(key) = queue.pop() {
        let Some(chunk) = chunks.get(key).filter(|_| seen.insert(key)) else {
            continue;
        };
        if !skip.contains(&chunk.file) {
            files.push(chunk.file.clone());
        }
        queue.extend(chunk.imports.iter().map(String::as_str));
    }
    files
}

impl Bundle {
    pub fn load() -> Self {
        let manifest = DIST.get_file("manifest.json").expect("沒有前端打包結果，先跑 build-web.sh");
        let chunks: HashMap<String, Chunk> = serde_json::from_slice(manifest.contents()).expect("manifest.json 格式不對");
        let (key, entry) = chunks.iter().find(|(_, c)| c.is_entry).expect("manifest.json 沒有進入點");
        let mut base = closure(&chunks, vec![key], &[]);
        base.retain(|f| *f != entry.file);
        let known = [base.as_slice(), std::slice::from_ref(&entry.file)].concat();

        // `messages/zh-TW.json?base` 是外框的，`?page={路徑}` 是那一頁的（web/messages.mjs）
        let messages = |want: &str| -> HashMap<String, Vec<String>> {
            chunks
                .keys()
                .filter_map(|k| {
                    Some((
                        k.split_once("/messages/")?
                            .1
                            .strip_suffix(want)?
                            .strip_suffix(".json?")?
                            .to_string(),
                        k,
                    ))
                })
                .map(|(locale, k)| (locale, closure(&chunks, vec![k], &known)))
                .collect()
        };
        // 每個 page.tsx 都是一個延後載入的檔案，路徑就是網址；`(main)` 這種只是分組
        let mut pages: Vec<Page> = chunks
            .keys()
            .filter_map(|k| {
                let (app, dir) = k.strip_suffix("/page.tsx")?.split_once("/app/")?;
                // 由內到外的每一層資料夾
                let up: Vec<_> = std::iter::successors(Some(dir), |d| d.rsplit_once('/').map(|(d, _)| d)).collect();
                let find = |d: &&str, name: &str| chunks.get_key_value(&format!("{app}/app/{d}/{name}.tsx")).map(|(k, _)| k.as_str());
                let mut from = vec![k.as_str()];
                from.extend(up.iter().filter_map(|d| find(d, "layout")));
                from.extend(up.iter().find_map(|d| find(d, "loading")));
                let segments: Vec<_> = dir.split('/').filter(|s| !s.starts_with('(')).map(str::to_string).collect();
                Some(Page {
                    messages: messages(&format!("page=/{}", segments.join("/"))),
                    segments,
                    files: closure(&chunks, from, &known),
                })
            })
            .collect();
        pages.sort_by_key(|p| p.segments.iter().filter(|s| s.starts_with('[')).count());
        Self {
            script: entry.file.clone(),
            styles: entry.css.clone(),
            messages: messages("base"),
            base,
            pages,
        }
    }

    fn page(&self, path: &str) -> Option<&Page> {
        let want: Vec<_> = path.split('/').filter(|s| !s.is_empty()).collect();
        self.pages
            .iter()
            .find(|p| p.segments.len() == want.len() && p.segments.iter().zip(&want).all(|(p, w)| p == w || p.starts_with('[')))
    }

    /// 不存在的後台網址要回真的 404
    pub fn has_admin_page(&self, path: &str) -> bool {
        self.page(path).is_some_and(|p| p.segments[0] == "admin")
    }

    /// 這個網址會用到的全部檔案。先告訴瀏覽器，不然要下載完一層才知道下一層，網路慢時會等好幾趟
    fn preload(&self, path: &str, locale: &str) -> impl Iterator<Item = &String> {
        let is_admin = path.starts_with("/admin");
        let messages = self.messages.get(locale).filter(|_| !is_admin);
        let page = self.page(path);
        self.base
            .iter()
            .chain(messages.into_iter().flatten())
            .chain(page.and_then(|p| p.messages.get(locale)).into_iter().flatten())
            .chain(page.map(|p| &p.files).into_iter().flatten())
    }
}

/// 依副檔名決定內容類型；不認得的一律不給
fn content_type(path: &str) -> Option<&'static str> {
    Some(match path.rsplit('.').next()? {
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "mp3" => "audio/mpeg",
        "woff2" => "font/woff2",
        _ => return None,
    })
}

pub async fn asset_file(Path(path): Path<String>) -> Response {
    match (DIST.get_file(&path), content_type(&path)) {
        (Some(file), Some(kind)) => crate::asset(kind, file.contents()).into_response(),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

pub struct Document<'a> {
    pub path: &'a str,
    pub status: StatusCode,
    pub lang: &'a str,
    pub head: Html,
    /// React 接手前先顯示的內容
    pub body: Html,
    /// 目前登入的管理員（只有後台頁有），隨頁面帶下去少等一趟
    pub me: Option<Value>,
    pub not_found: bool,
    pub index: bool,
}

pub fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .filter_map(|p| p.trim().split_once('='))
        .find(|(k, v)| *k == name && !v.is_empty())
        .map(|(_, v)| v)
}

/// 回應跟登入身分有關，一律不准快取。
/// 轉址沒寫的話會被瀏覽器存起來，登入前後的兩個轉址互相指就變成無限迴圈
pub fn private(res: impl IntoResponse) -> Response {
    let mut res = res.into_response();
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    res
}

impl App {
    /// 設定抓不到不影響內容，退回預設主題與全部功能
    pub async fn settings(&self) -> Settings {
        self.api.settings().await.unwrap_or_default()
    }

    pub fn csp(ws_url: &str, api_public_url: &str) -> HeaderValue {
        // 行內 style：目錄縮排、模糊底圖、背景動畫。blob:／data:：上傳前的圖片預覽、列印用的 iframe、提示音。
        // atlasacademy：FGO 工具由瀏覽器直接抓資料；api_public_url：後台的影片播放
        // cloudflareinsights：Cloudflare 流量統計，由 CF 在邊緣插進頁面，本機看不到
        let csp = format!(
            "default-src 'none'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data: blob:; font-src 'self'; \
             media-src 'self' blob: data: {api_public_url}; connect-src 'self' {ws_url} https://api.atlasacademy.io https://cloudflareinsights.com; frame-src 'self' blob:; \
             base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
        );
        HeaderValue::from_str(&csp).expect("WS_URL、API_PUBLIC_URL 不能放進標頭")
    }

    pub async fn document(&self, headers: &HeaderMap, member: &Member, d: Document<'_>) -> Response {
        let settings = self.settings().await;
        let mode = cookie(headers, "theme")
            .filter(|m| ["dark", "light"].contains(m))
            .unwrap_or(settings.default_mode());
        let index = d.index && !self.noindex;
        let boot = json!({
            "me": d.me,
            "hasSession": cookie(headers, admin::SESSION).is_some(),
            "member": member.id,
            "settings": settings.0,
            "wsUrl": self.ws_url,
            "apiPublicUrl": self.api_public_url,
            "lostLabel": crate::i18n::Locale::parse(d.lang).unwrap_or(crate::i18n::Locale::Zh).t("Ws", "disconnected"),
            "theme": settings.active_theme(),
            "notFound": d.not_found,
        });
        let hidden = crate::pages::hide_disabled_links(&settings);
        let body = html! {
            (DOCTYPE)
            html lang=(d.lang) class=[(mode == "dark").then_some("dark")] data-theme=(settings.active_theme()) data-default-mode=(settings.default_mode()) {
                head {
                    meta charset="utf-8";
                    meta name="viewport" content="width=device-width, initial-scale=1";
                    @if !index { meta name="robots" content="noindex"; }
                    (d.head)
                    script src={ "/theme.js?v=" (self.asset_version) } {}
                    @for css in &self.bundle.styles { link rel="stylesheet" href={ "/assets/" (css) }; }
                    @for js in self.bundle.preload(d.path, d.lang) { link rel="modulepreload" href={ "/assets/" (js) }; }
                    script type="module" src={ "/assets/" (self.bundle.script) } {}
                    link rel="icon" href="/icon.svg" type="image/svg+xml";
                    @if let Some(css) = hidden { style { (css) } }
                }
                body data-boot=(boot.to_string()) class="min-h-svh bg-linear-to-b from-primary-50 to-neutral-100 text-neutral-800 dark:from-primary-950 dark:to-neutral-900 dark:text-neutral-100" {
                    div id="root" { (d.body) }
                }
            }
        };
        let mut res = private((d.status, body));
        member.write_cookies(&mut res);
        let h = res.headers_mut();
        h.insert(header::CONTENT_SECURITY_POLICY, self.csp.clone());
        h.insert(header::REFERRER_POLICY, HeaderValue::from_static("strict-origin-when-cross-origin"));
        if !index {
            h.insert("x-robots-tag", HeaderValue::from_static("noindex"));
        }
        res
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_admin_pages() {
        let b = Bundle::load();
        for yes in ["/admin", "/admin/blogs", "/admin/blogs/x", "/admin/torrents/search"] {
            assert!(b.has_admin_page(yes), "{yes}");
        }
        for no in ["/admin/nope", "/admin/blogs/x/y", "/admin/logs/1"] {
            assert!(!b.has_admin_page(no), "{no}");
        }
        assert!(DIST.get_file(&b.script).is_some());
    }

    #[test]
    fn preloads_everything_a_page_needs_once() {
        let b = Bundle::load();
        for path in ["/zh-TW/contact", "/zh-TW/blogs", "/zh-TW/nope", "/admin", "/admin/blogs/x"] {
            let files: Vec<_> = b.preload(path, "zh-TW").collect();
            let unique: HashSet<_> = files.iter().collect();
            assert_eq!(files.len(), unique.len(), "{path} 有重複");
            assert!(files.iter().all(|f| DIST.get_file(f).is_some()), "{path}");
            assert!(!files.contains(&&b.script), "{path}");
            assert_eq!(
                files.iter().any(|f| f.starts_with("zh-TW-")),
                !path.starts_with("/admin"),
                "{path} 的翻譯檔"
            );
        }
        assert!(b.page("/zh-TW").unwrap().messages.is_empty(), "首頁只要外框的翻譯");
        for locale in ["zh-TW", "ja", "en"] {
            let own = &b.page("/zh-TW/games/colony").unwrap().messages[locale];
            assert!(
                b.preload("/zh-TW/games/colony", locale).any(|f| f == &own[0]),
                "遊戲頁另外帶自己的翻譯"
            );
        }
        let files = |path| b.preload(path, "zh-TW").count();
        assert!(files("/zh-TW/contact") > files("/zh-TW/nope"));
        assert!(files("/admin/blogs/x") > files("/admin/nope"));
    }
}
