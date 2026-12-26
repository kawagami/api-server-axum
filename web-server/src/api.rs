//! 向 backend 拿公開資料。快取：文章 5 分、列表與設定 1 分。
//! backend 出錯或卡住時用過期的舊資料頂著，並隔幾秒才重問，不讓每一頁都等到逾時。

use axum::http::HeaderMap;
use chrono::{Datelike, Utc};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const PER_PAGE: u32 = 10;
/// = backend 的單頁上限
pub const SITEMAP_PER_PAGE: u32 = 200;
/// 快取筆數上限：網址參數是訪客給的，沒有上限會被撐爆記憶體
const MAX_ENTRIES: usize = 200;
/// 失敗後隔幾秒才重問
const RETRY: u64 = 5;
/// 頁面主體（文章、列表）最多等多久
const FULL: Duration = Duration::from_secs(10);
/// 沒有也能出頁的（設定、標籤名稱、首頁最新文章）不值得讓人久等
const QUICK: Duration = Duration::from_secs(2);

#[derive(Deserialize)]
pub struct ImagePlaceholder {
    pub width: u32,
    pub height: u32,
    pub blur_data_url: Option<String>,
}

#[derive(Deserialize)]
pub struct Neighbor {
    pub id: String,
    pub title: Option<String>,
}

#[derive(Deserialize)]
pub struct Blog {
    pub markdown: String,
    pub title: Option<String>,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub locale: String,
    pub locales: Vec<String>,
    #[serde(default)]
    pub images: HashMap<String, ImagePlaceholder>,
    pub prev: Option<Neighbor>,
    pub next: Option<Neighbor>,
}

#[derive(Deserialize)]
pub struct Cover {
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub blur_data_url: Option<String>,
}

#[derive(Deserialize)]
pub struct ListItem {
    pub id: String,
    pub title: Option<String>,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub created_at: String,
    pub updated_at: String,
    pub author_name: Option<String>,
    pub image_count: usize,
    pub cover: Option<Cover>,
    #[serde(default)]
    pub locales: Vec<String>,
}

#[derive(Deserialize)]
pub struct List {
    pub data: Vec<ListItem>,
    pub total: u32,
}

#[derive(Deserialize)]
pub struct Tag {
    pub slug: String,
    pub labels: HashMap<String, Option<String>>,
}

#[derive(Deserialize)]
pub struct TagCount {
    pub tag: String,
    pub count: u32,
}

#[derive(Deserialize)]
pub struct TagCounts {
    pub total: u32,
    pub tags: Vec<TagCount>,
}

/// 公開設定（GET /settings/public）。原樣帶給前端，這裡只解讀用得到的幾個
#[derive(Default)]
pub struct Settings(pub Value);

impl Settings {
    pub fn active_theme(&self) -> &str {
        const THEMES: [&str; 7] = ["forest", "ocean", "sky", "sunset", "sakura", "grape", "mono"];
        let weekday = (Utc::now() + chrono::Duration::hours(8)).weekday().num_days_from_sunday();
        let theme = match self.0["site_theme"].as_str() {
            Some("auto") => self.0["theme_rotation"][weekday.to_string()].as_str(),
            fixed => fixed,
        };
        theme.filter(|t| THEMES.contains(t)).unwrap_or("forest")
    }

    /// 後台設定的預設深淺色；`system` = 跟隨系統
    pub fn default_mode(&self) -> &str {
        self.0["default_color_mode"]
            .as_str()
            .filter(|m| ["dark", "light"].contains(m))
            .unwrap_or("system")
    }

    /// 開著的功能；`None` = 全開
    pub fn enabled_features(&self) -> Option<Vec<&str>> {
        Some(self.0["enabled_features"].as_array()?.iter().filter_map(Value::as_str).collect())
    }
}

pub enum Error {
    NotFound,
    Upstream(String),
}

struct Entry {
    until: Instant,
    /// `None` = 剛失敗過，手上也沒有舊資料
    body: Option<Arc<[u8]>>,
}

pub struct Api {
    base: String,
    pub http: reqwest::Client,
    cache: Mutex<Cache>,
}

#[derive(Default)]
struct Cache {
    entries: HashMap<String, Entry>,
    /// 每次清快取加一：清之前就發出去的請求，回來時不能把舊資料寫回快取
    generation: u64,
}

impl Cache {
    fn put(&mut self, key: String, generation: u64, ttl: u64, body: Option<Arc<[u8]>>) {
        let now = Instant::now();
        if self.entries.len() >= MAX_ENTRIES {
            self.entries.retain(|k, e| e.until > now || *k == key);
        }
        if self.generation == generation && (self.entries.len() < MAX_ENTRIES || self.entries.contains_key(&key)) {
            let until = now + Duration::from_secs(ttl);
            self.entries.insert(key, Entry { until, body });
        }
    }
}

/// 轉給 backend 的請求。呼叫端已決定要不要帶 token
pub struct Forward<'a> {
    pub method: reqwest::Method,
    pub path: &'a str,
    pub query: Option<&'a str>,
    pub token: Option<&'a str>,
    /// 訪客 IP：不帶的話 backend 限流會把所有人算成同一個來源
    pub client_ip: Option<&'a str>,
    pub content_type: Option<&'a str>,
    pub body: Vec<u8>,
}

impl<'a> Forward<'a> {
    pub fn post(path: &'a str, headers: &'a HeaderMap, body: Vec<u8>) -> Self {
        Self {
            method: reqwest::Method::POST,
            path,
            query: None,
            token: None,
            client_ip: headers.get("cf-connecting-ip").and_then(|v| v.to_str().ok()),
            content_type: (!body.is_empty()).then_some("application/json"),
            body,
        }
    }
}

/// 文章列表的條件
#[derive(Default, Clone)]
pub struct Filter {
    pub page: u32,
    /// 標籤代號
    pub tag: Option<String>,
    pub q: Option<String>,
    /// `oldest`；沒有就是新到舊
    pub sort: Option<String>,
    pub author: Option<String>,
}

impl Api {
    pub fn new(base: String) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("web-server/0.1")
            .timeout(FULL)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("建立 HTTP client 失敗");
        Self {
            base,
            http,
            cache: Mutex::default(),
        }
    }

    async fn get<T: DeserializeOwned>(&self, path: &str, query: &[(&str, &str)], ttl: u64, timeout: Duration) -> Result<T, Error> {
        let bad = |e: String| Error::Upstream(format!("GET {path}: {e}"));
        let key = format!("{path}?{query:?}");
        let (generation, hit, has_old) = {
            let cache = self.cache.lock().unwrap();
            let entry = cache.entries.get(&key);
            let hit = entry.filter(|e| e.until > Instant::now()).map(|e| e.body.clone());
            (cache.generation, hit, entry.is_some_and(|e| e.body.is_some()))
        };
        match hit {
            Some(Some(body)) => return serde_json::from_slice(&body).map_err(|e| bad(e.to_string())),
            Some(None) => return Err(bad("剛失敗過，先不重問".into())),
            None => {}
        }
        // 手上有舊資料可以頂著，就不必久等
        let timeout = if has_old { timeout.min(QUICK) } else { timeout };
        let fetched = match self.fetch(path, query, timeout).await {
            Ok(body) => serde_json::from_slice(&body)
                .map(|value| (value, body))
                .map_err(|e| bad(e.to_string())),
            Err(e) => Err(e),
        };
        let mut cache = self.cache.lock().unwrap();
        match fetched {
            Ok((value, body)) => {
                cache.put(key, generation, ttl, Some(Arc::from(&body[..])));
                Ok(value)
            }
            Err(Error::NotFound) => {
                cache.entries.remove(&key);
                Err(Error::NotFound)
            }
            Err(Error::Upstream(e)) => {
                // 等的期間可能被 `forget` 清掉或被別人更新，所以重新拿一次
                let old = cache.entries.get(&key).and_then(|e| e.body.clone());
                let Some(body) = old else {
                    cache.put(key, generation, RETRY, None);
                    return Err(Error::Upstream(e));
                };
                cache.put(key, generation, RETRY, Some(body.clone()));
                eprintln!("{e}（先用舊資料）");
                serde_json::from_slice(&body).map_err(|e| bad(e.to_string()))
            }
        }
    }

    async fn fetch(&self, path: &str, query: &[(&str, &str)], timeout: Duration) -> Result<Vec<u8>, Error> {
        let bad = |e: String| Error::Upstream(format!("GET {path}: {e}"));
        let res = self
            .http
            .get(format!("{}{path}", self.base))
            .query(query)
            .timeout(timeout)
            .send()
            .await
            .map_err(|e| bad(e.to_string()))?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(Error::NotFound);
        }
        if !res.status().is_success() {
            return Err(bad(res.status().to_string()));
        }
        Ok(res.bytes().await.map_err(|e| bad(e.to_string()))?.to_vec())
    }

    pub async fn blog(&self, id: &str, locale: &str) -> Result<Blog, Error> {
        self.get(&format!("/blogs/{id}"), &[("locale", locale)], 300, FULL).await
    }

    pub async fn list(&self, locale: &str, f: &Filter) -> Result<List, Error> {
        let (page, per_page) = (f.page.to_string(), PER_PAGE.to_string());
        let mut q = vec![("locale", locale), ("page", &page), ("per_page", &per_page)];
        for (k, v) in [("tag", &f.tag), ("q", &f.q), ("sort", &f.sort), ("author", &f.author)] {
            q.extend(v.as_deref().map(|v| (k, v)));
        }
        self.get("/blogs", &q, 60, FULL).await
    }

    pub async fn latest(&self, locale: &str) -> Result<List, Error> {
        let query = [("locale", locale), ("page", "1"), ("per_page", "4")];
        self.get("/blogs", &query, 60, QUICK).await
    }

    pub async fn sitemap(&self, page: u32) -> Result<List, Error> {
        self.get(
            "/blogs",
            &[("page", &page.to_string()), ("per_page", &SITEMAP_PER_PAGE.to_string())],
            60,
            FULL,
        )
        .await
    }

    /// 每頁都要用。後台改標籤會清掉（key 在 `/blogs` 底下）；直接打後端新增的標籤，名稱最多晚 1 分鐘才對
    pub async fn tags(&self) -> Result<Vec<Tag>, Error> {
        self.get("/blogs/tags", &[], 60, QUICK).await
    }

    pub async fn tag_counts(&self, author: Option<&str>) -> Result<TagCounts, Error> {
        let query: Vec<_> = author.map(|a| ("author", a)).into_iter().collect();
        self.get("/blogs/tags/counts", &query, 60, FULL).await
    }

    pub async fn settings(&self) -> Result<Settings, Error> {
        self.get("/settings/public", &[], 60, QUICK).await.map(Settings)
    }

    /// 文章、標籤或設定被改過：前台要立刻看到新內容
    pub fn forget(&self, prefix: &str) {
        let mut cache = self.cache.lock().unwrap();
        cache.generation += 1;
        cache.entries.retain(|k, _| !k.starts_with(prefix));
    }

    /// 原樣轉送。`None` = 路徑被網址正規化改掉了（夾帶 `..` 之類），不送
    pub async fn forward(&self, f: Forward<'_>, timeout: Duration) -> Option<Result<reqwest::Response, reqwest::Error>> {
        let mut url = reqwest::Url::parse(&format!("{}{}", self.base, f.path)).ok()?;
        let prefix = reqwest::Url::parse(&self.base).ok()?.path().trim_end_matches('/').to_string();
        if url.path() != format!("{prefix}{}", f.path) {
            return None;
        }
        url.set_query(f.query);
        let mut req = self.http.request(f.method, url).timeout(timeout);
        if let Some(t) = f.token {
            req = req.bearer_auth(t);
        }
        if let Some(ip) = f.client_ip {
            req = req.header("CF-Connecting-IP", ip);
        }
        if let Some(c) = f.content_type {
            req = req.header(reqwest::header::CONTENT_TYPE, c);
        }
        if !f.body.is_empty() {
            req = req.body(f.body);
        }
        Some(req.send().await)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::State;
    use axum::http::StatusCode;
    use std::sync::atomic::{AtomicU16, AtomicUsize, Ordering::SeqCst};

    /// 假 backend：回指定的狀態碼並數被問了幾次；`HANG` = 收了連線不回應
    #[derive(Default)]
    struct Fake {
        status: AtomicU16,
        calls: AtomicUsize,
    }
    const HANG: u16 = 0;

    async fn start(status: u16) -> (Arc<Fake>, Api) {
        let fake = Arc::new(Fake::default());
        fake.status.store(status, SeqCst);
        let app = axum::Router::new()
            .fallback(|State(f): State<Arc<Fake>>| async move {
                f.calls.fetch_add(1, SeqCst);
                let status = f.status.load(SeqCst);
                if status == HANG {
                    std::future::pending::<()>().await;
                }
                (StatusCode::from_u16(status).unwrap(), r#"{"site_theme":"ocean"}"#)
            })
            .with_state(fake.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = Api::new(format!("http://{}", listener.local_addr().unwrap()));
        tokio::spawn(async move { axum::serve(listener, app).await });
        (fake, api)
    }

    fn expire(api: &Api) {
        for e in api.cache.lock().unwrap().entries.values_mut() {
            e.until = Instant::now();
        }
    }

    async fn theme(api: &Api) -> Option<String> {
        Some(api.settings().await.ok()?.active_theme().to_string())
    }

    #[tokio::test]
    async fn old_data_covers_a_failing_backend() {
        let (fake, api) = start(200).await;
        assert_eq!(theme(&api).await.as_deref(), Some("ocean"));
        fake.status.store(500, SeqCst);
        expire(&api);
        for _ in 0..3 {
            assert_eq!(theme(&api).await.as_deref(), Some("ocean"));
        }
        assert_eq!(fake.calls.load(SeqCst), 2, "失敗後幾秒內不重問");

        // 後台改過設定：舊的不能再拿出來
        api.forget("/settings");
        assert_eq!(theme(&api).await, None);

        // 恢復後過了等待時間就拿得到
        fake.status.store(200, SeqCst);
        expire(&api);
        assert_eq!(theme(&api).await.as_deref(), Some("ocean"));

        // 已經不存在的東西不能用舊資料頂
        fake.status.store(404, SeqCst);
        expire(&api);
        assert!(matches!(api.settings().await, Err(Error::NotFound)));
        fake.status.store(500, SeqCst);
        assert_eq!(theme(&api).await, None);
    }

    #[tokio::test]
    async fn a_hanging_backend_costs_one_short_wait() {
        let (fake, api) = start(HANG).await;
        let begin = Instant::now();
        for _ in 0..3 {
            assert_eq!(theme(&api).await, None);
        }
        assert!(begin.elapsed() < QUICK * 2, "{:?}", begin.elapsed());
        assert_eq!(fake.calls.load(SeqCst), 1);
    }
}
