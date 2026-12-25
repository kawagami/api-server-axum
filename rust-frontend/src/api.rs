//! 向 backend 拿公開資料。快取時間對齊 Next.js 版（文章 5 分、列表與設定 1 分）。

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
    body: Arc<[u8]>,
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
            .user_agent("rust-frontend/0.1")
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("建立 HTTP client 失敗");
        Self {
            base,
            http,
            cache: Mutex::default(),
        }
    }

    async fn get<T: DeserializeOwned>(&self, path: &str, query: &[(&str, &str)], ttl: u64) -> Result<T, Error> {
        let bad = |e: String| Error::Upstream(format!("GET {path}: {e}"));
        let key = format!("{path}?{query:?}");
        let mut generation = 0;
        if ttl > 0 {
            let hit = {
                let cache = self.cache.lock().unwrap();
                generation = cache.generation;
                cache.entries.get(&key).filter(|e| e.until > Instant::now()).map(|e| e.body.clone())
            };
            if let Some(body) = hit {
                return serde_json::from_slice(&body).map_err(|e| bad(e.to_string()));
            }
        }
        let res = self
            .http
            .get(format!("{}{path}", self.base))
            .query(query)
            .send()
            .await
            .map_err(|e| bad(e.to_string()))?;
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(Error::NotFound);
        }
        if !res.status().is_success() {
            return Err(bad(res.status().to_string()));
        }
        let body = res.bytes().await.map_err(|e| bad(e.to_string()))?;
        let value = serde_json::from_slice(&body).map_err(|e| bad(e.to_string()))?;
        if ttl > 0 {
            let now = Instant::now();
            let mut cache = self.cache.lock().unwrap();
            if cache.entries.len() >= MAX_ENTRIES {
                cache.entries.retain(|_, e| e.until > now);
            }
            if cache.generation == generation && (cache.entries.len() < MAX_ENTRIES || cache.entries.contains_key(&key)) {
                cache.entries.insert(
                    key,
                    Entry {
                        until: now + Duration::from_secs(ttl),
                        body: Arc::from(&body[..]),
                    },
                );
            }
        }
        Ok(value)
    }

    pub async fn blog(&self, id: &str, locale: &str) -> Result<Blog, Error> {
        self.get(&format!("/blogs/{id}"), &[("locale", locale)], 300).await
    }

    pub async fn list(&self, locale: &str, f: &Filter) -> Result<List, Error> {
        let (page, per_page) = (f.page.to_string(), PER_PAGE.to_string());
        let mut q = vec![("locale", locale), ("page", &page), ("per_page", &per_page)];
        for (k, v) in [("tag", &f.tag), ("q", &f.q), ("sort", &f.sort), ("author", &f.author)] {
            q.extend(v.as_deref().map(|v| (k, v)));
        }
        self.get("/blogs", &q, 60).await
    }

    pub async fn latest(&self, locale: &str) -> Result<List, Error> {
        self.get("/blogs", &[("locale", locale), ("page", "1"), ("per_page", "4")], 60)
            .await
    }

    pub async fn sitemap(&self, page: u32) -> Result<List, Error> {
        self.get(
            "/blogs",
            &[("page", &page.to_string()), ("per_page", &SITEMAP_PER_PAGE.to_string())],
            60,
        )
        .await
    }

    /// 不快取，與 Next.js 版一致：新標籤要立刻顯示正確名稱
    pub async fn tags(&self) -> Result<Vec<Tag>, Error> {
        self.get("/blogs/tags", &[], 0).await
    }

    pub async fn tag_counts(&self, author: Option<&str>) -> Result<TagCounts, Error> {
        let query: Vec<_> = author.map(|a| ("author", a)).into_iter().collect();
        self.get("/blogs/tags/counts", &query, 0).await
    }

    pub async fn settings(&self) -> Result<Settings, Error> {
        self.get("/settings/public", &[], 60).await.map(Settings)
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
