//! 前台 React 頁面、404、轉址、sitemap 與 robots。
//!
//! 各頁的 HTML 在打包時就產生好（`web/prerender.tsx`），這裡依登入狀態與功能開關決定給不給，再補上會變的部分。

use crate::api::Settings;
use crate::i18n::Locale;
use crate::member::Member;
use crate::shell::{cookie, private, Document, DIST};
use crate::{admin, page, App, Shared};
use axum::extract::State;
use axum::http::{header, HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Redirect, Response};
use maud::{html, Html};
use serde_json::Value;
use std::collections::HashSet;
use std::fmt::Write;

const HEAD_END: &str = "<!--head-->";
const SLOT: &str = "<!--page-->";
/// 要登入才能看的頁（含底下各層）
const MEMBER_PATHS: [&str; 3] = ["/dashboard", "/profile", "/food-log"];

/// 路徑需要的功能開關，任一個開著就放行；第一條符合的生效。要跟 `frontend/libs/site-nav.ts`、`home-features.ts` 的 `feature` 一致（有測試）
const FEATURES: [(&str, &[&str], bool); 9] = [
    ("/blogs", &["blog"], false),
    ("/vocab", &["vocab"], false),
    ("/vocab-ja", &["vocab"], false),
    ("/contact", &["message"], false),
    ("/games", &["games"], false),
    // 只管 /tools 本身：一般工具全關、排班還開著時仍有東西可看
    ("/tools", &["tools", "roster"], true),
    ("/tools/roster", &["roster"], false),
    ("/tools", &["tools"], false),
    ("/food-log", &["food_log"], false),
];

fn is_under(path: &str, root: &str) -> bool {
    path.strip_prefix(root).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn is_enabled(rest: &str, settings: &Settings) -> bool {
    let rule = FEATURES
        .iter()
        .find(|(p, _, exact)| if *exact { rest == *p } else { is_under(rest, p) });
    match (rule, settings.enabled_features()) {
        (Some((_, need, _)), Some(enabled)) => need.iter().any(|f| enabled.contains(f)),
        _ => true,
    }
}

/// 導覽與卡片是打包時產生的，列著全部功能；關掉的先藏起來，等 React 接手後才是真的拿掉
pub fn hide_disabled_links(settings: &Settings) -> Option<String> {
    settings.enabled_features()?;
    let mut css = String::new();
    for l in Locale::ALL.map(Locale::code) {
        for (path, _, exact) in FEATURES {
            if !is_enabled(path, settings) {
                let _ = write!(css, "a[href=\"/{l}{path}\"]");
                if !exact {
                    let _ = write!(css, ",a[href^=\"/{l}{path}/\"]");
                }
                css.push_str("{display:none}");
            }
        }
    }
    (!css.is_empty()).then_some(css)
}

/// 首頁的功能卡片。打包時產生的 HTML 列著全部，這裡依後台設定挑出要顯示的、排好順序，
/// 不然網路慢時會先看到全部、React 接手後才變少。規則同 `frontend/libs/home-features.ts` 的 `resolveHomeFeatures`
fn home_cards(html: &str, settings: &Settings) -> Option<String> {
    let (before, rest) = html.split_once("<section data-count=\"")?;
    let (section, after) = rest.split_once("</section>")?;
    let (open, cards) = section.split_once('>')?;
    let attrs = open.split_once('"')?.1;
    let field = |card: &str, name: &str| Some(card.split_once(&format!("{name}=\""))?.1.split_once('"')?.0.to_string());
    let all: Vec<_> = cards
        .split_inclusive("</a>")
        .filter_map(|card| Some((field(card, "data-card")?, field(card, "data-feature"), card)))
        .collect();
    let mut wanted: Vec<&str> = match settings.0["home_features"].as_array() {
        Some(keys) => keys.iter().filter_map(Value::as_str).collect(),
        None => all.iter().map(|(key, ..)| key.as_str()).collect(),
    };
    let mut seen = HashSet::new();
    wanted.retain(|key| seen.insert(*key));
    let enabled = settings.enabled_features();
    let shown: Vec<&str> = wanted
        .iter()
        .filter_map(|key| all.iter().find(|(k, ..)| k == key))
        .filter(|(_, feature, _)| match (feature, &enabled) {
            (Some(f), Some(on)) => on.contains(&f.as_str()),
            _ => true,
        })
        .map(|(.., card)| *card)
        .collect();
    if shown.is_empty() {
        return Some(format!("{before}{after}"));
    }
    Some(format!(
        "{before}<section data-count=\"{}\"{attrs}>{}</section>{after}",
        shown.len(),
        shown.concat()
    ))
}

/// 網址的語系與其餘路徑（首頁是空字串）
fn split_locale(path: &str) -> Option<(Locale, &str)> {
    let rest = path.strip_prefix('/')?;
    let (l, _) = rest.split_once('/').unwrap_or((rest, ""));
    Some((Locale::parse(l)?, &rest[l.len()..]))
}

/// 沒有語系的網址要用哪個語系：上次選的 ＞ 瀏覽器偏好 ＞ 中文
pub fn preferred_locale(headers: &HeaderMap) -> Locale {
    if let Some(l) = cookie(headers, "NEXT_LOCALE").and_then(Locale::parse) {
        return l;
    }
    let accept = headers
        .get(header::ACCEPT_LANGUAGE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let mut wanted: Vec<(f32, Locale)> = accept
        .split(',')
        .filter_map(|part| {
            let (tag, q) = part.trim().split_once(";q=").unwrap_or((part.trim(), "1"));
            let locale = match tag.split('-').next()?.to_ascii_lowercase().as_str() {
                "zh" => Locale::Zh,
                "en" => Locale::En,
                "ja" => Locale::Ja,
                _ => return None,
            };
            Some((q.parse().unwrap_or(0.0), locale))
        })
        .collect();
    wanted.sort_by(|a, b| b.0.total_cmp(&a.0));
    wanted.first().map_or(Locale::Zh, |(_, l)| *l)
}

/// 搬過家的舊網址（永久轉址）
fn moved(path: &str) -> Option<String> {
    if let Some(rest) = path.strip_prefix("/zh-CN").filter(|r| r.is_empty() || r.starts_with('/')) {
        return Some(format!("/zh-TW{rest}"));
    }
    let to = |rest: &str| {
        Some(match rest {
            "/convert-text" => "/tools/convert-text",
            "/countdown" | "/tools/countdown" | "/tools/alarm" | "/tools/hourly-chime" => "/tools/timers",
            "/new-password" => "/tools/new-password",
            "/roster" => "/tools/roster",
            _ => return None,
        })
    };
    match split_locale(path) {
        Some((l, rest)) if rest.starts_with("/tools/") => Some(format!("/{}{}", l.code(), to(rest)?)),
        Some(_) => None,
        None => to(path).map(str::to_string),
    }
}

/// 通過檢查的前台請求
pub struct Visit {
    pub path: String,
    pub locale: Locale,
    pub member: Member,
}

pub struct Content<'a> {
    pub head: Html,
    pub body: &'a str,
    pub status: StatusCode,
    pub index: bool,
}

impl App {
    /// 每個前台頁面共通的檢查：續期、已登入不看登入頁、功能開關、會員頁要登入。`Err` 是該直接回的回應
    pub async fn enter(&self, locale: Locale, rest: &str, uri: &Uri, headers: &HeaderMap) -> Result<Visit, Response> {
        let (member, settings) = tokio::join!(self.member(headers), self.settings());
        let l = locale.code();
        let visit = Visit {
            path: format!("/{l}{rest}"),
            locale,
            member,
        };
        let redirect = |to: &str| {
            let mut res = private(Redirect::temporary(to));
            visit.member.write_cookies(&mut res);
            res
        };
        if rest == "/login" && visit.member.id.is_some() {
            let fallback = format!("/{l}/dashboard");
            let asked = reqwest::Url::parse("http://site.invalid")
                .and_then(|b| b.join(&uri.to_string()))
                .ok()
                .and_then(|u| u.query_pairs().find(|(k, _)| k == "redirect").map(|(_, v)| v.into_owned()));
            let to = admin::safe_redirect(asked.as_deref(), &fallback);
            // 指回登入頁會無限轉址
            let path = to.split(['?', '#']).next().unwrap_or_default();
            let is_login = path == "/login" || split_locale(path).is_some_and(|(_, r)| r == "/login");
            return Err(redirect(if is_login { &fallback } else { &to }));
        }
        if !is_enabled(rest, &settings) || (rest == "/changelog" && self.github_repo.is_none()) {
            return Err(self.not_found(headers, &visit).await);
        }
        if visit.member.id.is_none() && MEMBER_PATHS.iter().any(|p| is_under(rest, p)) {
            return Err(redirect(&admin::login_url(&format!("/{l}/login"), uri)));
        }
        Ok(visit)
    }

    /// 內容放進導覽列與頁尾之間
    pub async fn public_page(&self, headers: &HeaderMap, visit: &Visit, content: Content<'_>, not_found: bool) -> Response {
        let l = visit.locale.code();
        let who = if visit.member.id.is_some() { "member" } else { "guest" };
        let frame = file(&format!("frames/{l}-{who}.html")).expect("build-web.sh 一定會產生外框");
        let (top, bottom) = frame.split_once(SLOT).expect("外框一定有放內容的位置");
        let mut body = String::with_capacity(frame.len() + content.body.len());
        body.extend([top, content.body, bottom]);
        self.document(
            headers,
            &visit.member,
            Document {
                path: &visit.path,
                status: content.status,
                lang: l,
                head: content.head,
                body: Html::from_already_escaped(body),
                me: None,
                not_found,
                index: content.index,
            },
        )
        .await
    }

    pub async fn not_found(&self, headers: &HeaderMap, visit: &Visit) -> Response {
        let html = file(&format!("pages/{}/404.html", visit.locale.code())).expect("build-web.sh 一定會產生 404");
        let (head, body) = html.split_once(HEAD_END).expect("頁面一定有分隔");
        let content = Content {
            head: raw(head),
            body,
            status: StatusCode::NOT_FOUND,
            index: false,
        };
        self.public_page(headers, visit, content, true).await
    }

    /// 首頁的最新文章。抓不到就不顯示，不讓首頁打不開
    async fn latest_posts(&self, locale: Locale) -> Html {
        let (list, tags) = tokio::join!(self.api.latest(locale.code()), self.api.tags());
        match list {
            Ok(l) => page::latest_posts(&l.data, &tags.unwrap_or_default(), locale),
            Err(_) => html! {},
        }
    }
}

fn file(path: &str) -> Option<&'static str> {
    DIST.get_file(path)?.contents_utf8()
}

/// 自己打包出來的 HTML
fn raw(html: &str) -> Html {
    Html::from_already_escaped(html.to_string())
}

/// 其他路由都沒接到的請求：前台頁面、轉址，或 404
pub async fn public(State(app): Shared, method: Method, uri: Uri, headers: HeaderMap) -> Response {
    let path = uri.path();
    let last = path.rsplit('/').next().unwrap_or_default();
    // 檔案與 API 打錯：不需要整頁的 404，也不能轉址
    let is_page = !last.contains('.') && !["/api", "/auth", "/assets", "/image"].iter().any(|p| is_under(path, p));
    if !is_page || (method != Method::GET && method != Method::HEAD) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let query = uri.query().map(|q| format!("?{q}")).unwrap_or_default();
    if let Some(to) = moved(path) {
        return Redirect::permanent(&format!("{to}{query}")).into_response();
    }
    if path == "/admin/" {
        return private(Redirect::temporary(&format!("/admin{query}")));
    }
    let Some((locale, rest)) = split_locale(path) else {
        // 前面一定接語系，`//evil.example` 這種路徑不會變成別的網站
        let to = path.trim_end_matches('/');
        return private(Redirect::temporary(&format!("/{}{to}{query}", preferred_locale(&headers).code())));
    };
    if path.ends_with('/') {
        return Redirect::permanent(&format!("{}{query}", path.trim_end_matches('/'))).into_response();
    }
    let visit = match app.enter(locale, rest, &uri, &headers).await {
        Ok(v) => v,
        Err(res) => return res,
    };
    let name = match rest {
        "" => "/index",
        // 這兩個是檔名，不是網址
        "/index" | "/404" => return app.not_found(&headers, &visit).await,
        r => r,
    };
    let Some(html) = file(&format!("pages/{}{name}.html", locale.code())) else {
        return app.not_found(&headers, &visit).await;
    };
    let (head, body) = html.split_once(HEAD_END).expect("頁面一定有分隔");
    let latest = if body.contains(SLOT) {
        app.latest_posts(locale).await.into_string()
    } else {
        String::new()
    };
    let mut body = body.replace(SLOT, &latest);
    if rest.is_empty() {
        body = home_cards(&body, &app.settings().await).unwrap_or(body);
    }
    let content = Content {
        head: raw(head),
        body: &body,
        status: StatusCode::OK,
        index: true,
    };
    app.public_page(&headers, &visit, content, false).await
}

// ── 搜尋引擎 ────────────────────────────────────────────────────────────────

pub async fn robots(State(app): Shared) -> Response {
    let body = if app.noindex {
        "User-Agent: *\nDisallow: /\n".to_string()
    } else {
        format!(
            "User-Agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\nDisallow: /auth/\nDisallow: /*/dashboard\nDisallow: /*/profile\nDisallow: /*/login\n\nSitemap: {}/sitemap.xml\n",
            page::MAIN_SITE
        )
    };
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], body).into_response()
}

const CORE: [(&str, f32); 8] = [
    ("", 1.0),
    ("/blogs", 0.9),
    ("/about", 0.6),
    ("/tools", 0.7),
    ("/games", 0.7),
    ("/vocab", 0.6),
    ("/vocab-ja", 0.6),
    ("/contact", 0.4),
];

/// 打包出來的頁面裡，指定目錄底下的那一層（`/tools/timers` …），新工具與新遊戲自動列入
fn pages_in(dir: &str) -> Vec<String> {
    let files = DIST.get_dir(format!("pages/zh-TW/{dir}")).map(|d| d.files()).into_iter().flatten();
    files
        .filter_map(|f| Some(format!("/{dir}/{}", f.path().file_stem()?.to_str()?)))
        .collect()
}

fn entry(out: &mut String, path: &str, priority: f32, modified: Option<&str>, locales: &[&str]) {
    let site = page::MAIN_SITE;
    for l in locales {
        let _ = write!(out, "<url><loc>{site}/{l}{path}</loc>");
        for alt in locales {
            let _ = write!(
                out,
                "<xhtml:link rel=\"alternate\" hreflang=\"{alt}\" href=\"{site}/{alt}{path}\"/>"
            );
        }
        if let Some(m) = modified {
            let _ = write!(out, "<lastmod>{}</lastmod>", html! { (m) }.into_string());
        }
        let _ = writeln!(out, "<priority>{priority}</priority></url>");
    }
}

pub async fn sitemap(State(app): Shared) -> Response {
    let settings = app.settings().await;
    let all = Locale::ALL.map(Locale::code);
    let mut out = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\" xmlns:xhtml=\"http://www.w3.org/1999/xhtml\">\n",
    );
    let core = CORE.iter().map(|(p, n)| (p.to_string(), *n));
    let more = ["tools", "games"].into_iter().flat_map(pages_in).map(|p| (p, 0.5));
    let changelog = app.github_repo.iter().map(|_| ("/changelog".to_string(), 0.5));
    for (path, priority) in core.chain(more).chain(changelog) {
        if is_enabled(&path, &settings) {
            entry(&mut out, &path, priority, None, &all);
        }
    }
    // 文章清單抓不到只是少了文章，其餘照給
    if is_enabled("/blogs", &settings) {
        for page in 1..=50 {
            let Ok(list) = app.api.sitemap(page).await else { break };
            for b in &list.data {
                let locales: Vec<_> = b
                    .locales
                    .iter()
                    .map(String::as_str)
                    .filter(|l| Locale::parse(l).is_some())
                    .collect();
                entry(&mut out, &format!("/blogs/{}", b.id), 0.8, Some(&b.updated_at), &locales);
            }
            if list.data.len() < crate::api::SITEMAP_PER_PAGE as usize {
                break;
            }
        }
    }
    out.push_str("</urlset>\n");
    ([(header::CONTENT_TYPE, "application/xml; charset=utf-8")], out).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn indexed_pages_link_their_translations() {
        // /blogs 的標頭由 page.rs 即時產生
        let core = CORE.iter().map(|(p, _)| p.to_string()).filter(|p| p != "/blogs");
        for path in core.chain(pages_in("tools")).chain(pages_in("games")) {
            let name = if path.is_empty() { "/index" } else { &path };
            let html = file(&format!("pages/ja{name}.html")).unwrap_or_else(|| panic!("沒有 {path}"));
            for want in [
                format!(r#"<link rel="canonical" href="{}/ja{path}"/>"#, page::MAIN_SITE),
                format!(r#"<link rel="alternate" hrefLang="en" href="{}/en{path}"/>"#, page::MAIN_SITE),
            ] {
                assert!(html.contains(&want), "{path} 少了 {want}，page.tsx 要寫 localeAlternates");
            }
        }
    }

    #[test]
    fn features_gate_their_routes() {
        let only = |f: &[&str]| Settings(json!({ "enabled_features": f }));
        assert!(is_enabled("/tools", &only(&["roster"])) && is_enabled("/tools/roster", &only(&["roster"])));
        assert!(!is_enabled("/tools/timers", &only(&["roster"])) && !is_enabled("/tools/roster", &only(&["tools"])));
        assert!(!is_enabled("/games/go", &only(&["blog"])) && is_enabled("/about", &only(&[])));
        assert!(is_enabled("/vocab-ja", &only(&["vocab"])) && !is_enabled("/vocab-ja", &only(&[])));
        for open in [json!({}), json!({ "enabled_features": "all" })] {
            assert!(is_enabled("/games/go", &Settings(open)));
        }
        let css = hide_disabled_links(&only(&["roster"])).unwrap();
        assert!(css.contains("a[href^=\"/ja/games/\"]") && !css.contains("a[href=\"/ja/tools/roster\"]"));
        assert_eq!(hide_disabled_links(&Settings(json!({}))), None);
    }

    #[test]
    fn home_cards_follow_settings() {
        let html = file("pages/zh-TW/index.html").unwrap();
        let show = |settings: Value| {
            let out = home_cards(html, &Settings(settings)).expect("首頁找不到卡片區");
            let count = out
                .split_once("data-count=\"")
                .map(|(_, r)| r.split('"').next().unwrap().to_string());
            let keys: Vec<_> = out
                .split("data-card=\"")
                .skip(1)
                .map(|r| r.split('"').next().unwrap().to_string())
                .collect();
            assert_eq!(count.unwrap_or("0".into()), keys.len().to_string());
            keys.join(",")
        };
        assert_eq!(show(json!({})), "blog,vocab,games,tools,about");
        assert_eq!(show(json!({ "home_features": "壞掉的值" })), "blog,vocab,games,tools,about");
        assert_eq!(show(json!({ "home_features": ["tools", "blog", "tools", "nope"] })), "tools,blog");
        assert_eq!(
            show(json!({ "home_features": ["blog", "about", "games"], "enabled_features": ["games"] })),
            "about,games"
        );
        assert_eq!(show(json!({ "home_features": [] })), "");
    }

    #[test]
    fn navigation_agrees_with_route_features() {
        let nav = [
            include_str!("../../frontend/libs/site-nav.ts"),
            include_str!("../../frontend/libs/home-features.ts"),
        ];
        let field = |line: &str, name: &str| Some(line.split_once(&format!("{name}: \""))?.1.split('"').next()?.to_string());
        let none = Settings(json!({ "enabled_features": [] }));
        let mut seen = 0;
        for line in nav.iter().flat_map(|src| src.lines()) {
            let Some(href) = field(line, "href") else { continue };
            seen += 1;
            match field(line, "feature") {
                Some(f) => {
                    assert!(!is_enabled(&href, &none), "{href} 關掉 {f} 還開得了");
                    assert!(
                        is_enabled(&href, &Settings(json!({ "enabled_features": [f] }))),
                        "{href} 開了 {f} 還是擋"
                    );
                }
                None => assert!(is_enabled(&href, &none), "{href} 不受開關控制"),
            }
        }
        assert!(seen > 15, "只找到 {seen} 條，檔案格式變了？");
    }

    #[test]
    fn old_urls_move() {
        for (from, to) in [
            ("/zh-CN", "/zh-TW"),
            ("/zh-CN/blogs/x", "/zh-TW/blogs/x"),
            ("/countdown", "/tools/timers"),
            ("/en/tools/alarm", "/en/tools/timers"),
            ("/tools/alarm", "/tools/timers"),
        ] {
            assert_eq!(moved(from).as_deref(), Some(to), "{from}");
        }
        for same in ["/zh-CNx", "/en/countdown", "/en/tools/timers", "/", "/en"] {
            assert_eq!(moved(same), None, "{same}");
        }
    }

    #[test]
    fn picks_a_locale() {
        let with = |k: &'static str, v: &str| [(k.parse().unwrap(), v.parse().unwrap())].into_iter().collect::<HeaderMap>();
        assert_eq!(preferred_locale(&HeaderMap::new()), Locale::Zh);
        assert_eq!(preferred_locale(&with("accept-language", "fr, ja;q=0.5, en-US;q=0.9")), Locale::En);
        assert_eq!(preferred_locale(&with("cookie", "NEXT_LOCALE=ja")), Locale::Ja);
        assert_eq!(split_locale("/en"), Some((Locale::En, "")));
        assert_eq!(split_locale("/ja/tools/go"), Some((Locale::Ja, "/tools/go")));
        assert_eq!(split_locale("/english"), None);
    }

    #[test]
    fn every_page_is_built_in_every_locale() {
        for l in Locale::ALL.map(Locale::code) {
            for p in [
                "index",
                "404",
                "about",
                "login",
                "dashboard/notifications",
                "tools/roster/view",
                "games/go",
            ] {
                let html = file(&format!("pages/{l}/{p}.html")).unwrap_or_else(|| panic!("缺 {l}/{p}"));
                assert!(html.contains(HEAD_END) && html.contains("<title>"));
            }
            assert!(file(&format!("pages/{l}/index.html")).unwrap().contains(SLOT));
        }
        assert!(pages_in("games").len() >= 9);
    }
}
