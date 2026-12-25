//! 縮圖：`/image/{寬}/{media 上的路徑}`，取代 Next.js 的 `/_next/image`。
//! 來源網域固定，網址只帶路徑，不會被當成代抓任意網站的工具。

use crate::{asset, Shared};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Redirect, Response};
use image::{ImageReader, Limits};
use std::collections::{HashMap, VecDeque};
use std::io::Cursor;
use std::sync::{Arc, Mutex};
use tokio::sync::Semaphore;

/// 與 `web/shims/image.tsx` 的 WIDTHS、MEDIA 一致
pub const WIDTHS: [u32; 5] = [128, 256, 640, 1080, 1920];
pub const MEDIA: &str = "https://media.kawa.homes/";
const MAX_SOURCE: usize = 10 * 1024 * 1024;
const MAX_ALLOC: u64 = 96 * 1024 * 1024;
const QUALITY: f32 = 75.0;
/// 記憶體裡最多留多少做好的縮圖；前面還有 Cloudflare 與瀏覽器的快取
const MAX_CACHE: usize = 16 * 1024 * 1024;

#[derive(Default)]
struct Cache {
    entries: HashMap<String, Arc<[u8]>>,
    order: VecDeque<String>,
    size: usize,
}

pub struct Thumbnails {
    cache: Mutex<Cache>,
    /// 一次只做一張：解開一張大圖要數十 MB
    jobs: Semaphore,
}

impl Default for Thumbnails {
    fn default() -> Self {
        Self {
            cache: Mutex::default(),
            jobs: Semaphore::new(1),
        }
    }
}

impl Thumbnails {
    fn get(&self, key: &str) -> Option<Arc<[u8]>> {
        self.cache.lock().unwrap().entries.get(key).cloned()
    }

    fn put(&self, key: String, body: Arc<[u8]>) {
        let mut c = self.cache.lock().unwrap();
        c.size += body.len();
        if let Some(old) = c.entries.insert(key.clone(), body) {
            c.size -= old.len();
        } else {
            c.order.push_back(key);
        }
        while c.size > MAX_CACHE {
            let Some(oldest) = c.order.pop_front() else { break };
            if let Some(old) = c.entries.remove(&oldest) {
                c.size -= old.len();
            }
        }
    }
}

fn shrink(source: &[u8], width: u32) -> Result<Vec<u8>, String> {
    let mut reader = ImageReader::new(Cursor::new(source))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let img = reader.decode().map_err(|e| e.to_string())?;
    if img.width() <= width {
        return Err("原圖就不比要的大".into());
    }
    let small = img.resize(width, u32::MAX, image::imageops::FilterType::Triangle);
    drop(img);
    let (w, h) = (small.width(), small.height());
    let out = if small.color().has_alpha() {
        webp::Encoder::from_rgba(&small.to_rgba8(), w, h).encode_simple(false, QUALITY)
    } else {
        webp::Encoder::from_rgb(&small.to_rgb8(), w, h).encode_simple(false, QUALITY)
    };
    out.map(|o| o.to_vec()).map_err(|e| format!("{e:?}"))
}

/// glibc 會把用過的記憶體留著備用，解過幾張大圖就永遠多佔上百 MB；做完立刻還給系統
fn release_memory() {
    #[cfg(target_env = "gnu")]
    // SAFETY: 只整理 malloc 自己的空閒區塊，沒有前置條件
    unsafe {
        libc::malloc_trim(0);
    }
}

/// 路徑能不能接在 MEDIA 後面：不能跳出去，也不收查詢字串
fn is_plain_path(path: &str) -> bool {
    !path.is_empty()
        && path.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b))
        && path.split('/').all(|s| !s.is_empty() && !s.starts_with('.'))
}

pub async fn thumbnail(State(app): Shared, Path((width, path)): Path<(u32, String)>) -> Response {
    if !WIDTHS.contains(&width) || !is_plain_path(&path) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let key = format!("{width}/{path}");
    if let Some(body) = app.thumbnails.get(&key) {
        return asset("image/webp", body.to_vec()).into_response();
    }
    let _job = app.thumbnails.jobs.acquire().await;
    // 排隊時前一個人可能剛做好同一張
    if let Some(body) = app.thumbnails.get(&key) {
        return asset("image/webp", body.to_vec()).into_response();
    }
    let source = format!("{MEDIA}{path}");
    let made = async {
        let res = app.api.http.get(&source).send().await.map_err(|e| e.to_string())?;
        if !res.status().is_success() || res.content_length().is_some_and(|n| n > MAX_SOURCE as u64) {
            return Err(format!("{} {:?} bytes", res.status(), res.content_length()));
        }
        let bytes = res.bytes().await.map_err(|e| e.to_string())?;
        tokio::task::spawn_blocking(move || {
            let made = shrink(&bytes, width);
            drop(bytes);
            release_memory();
            made
        })
        .await
        .map_err(|e| e.to_string())?
    };
    match made.await {
        Ok(body) => {
            let body: Arc<[u8]> = body.into();
            app.thumbnails.put(key, body.clone());
            asset("image/webp", body.to_vec()).into_response()
        }
        // 做不出縮圖就看原圖，不要破圖
        Err(e) => {
            eprintln!("thumbnail {key}: {e}");
            Redirect::temporary(&source).into_response()
        }
    }
}

/// `<img>` 的 `srcset`；不是自家圖或本來就小的不用
pub fn srcset(url: &str, width: u32) -> Option<String> {
    let path = url.strip_prefix(MEDIA).filter(|p| is_plain_path(p))?;
    let smaller: Vec<_> = WIDTHS.into_iter().filter(|w| *w < width).collect();
    (!smaller.is_empty()).then(|| {
        let mut set: Vec<_> = smaller.iter().map(|w| format!("/image/{w}/{path} {w}w")).collect();
        set.push(format!("{url} {width}w"));
        set.join(", ")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shrinks_and_keeps_ratio() {
        let img = image::RgbImage::from_fn(800, 400, |x, y| image::Rgb([x as u8, y as u8, 0]));
        let mut png = Vec::new();
        image::DynamicImage::from(img)
            .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let small = shrink(&png, 256).unwrap();
        let out = image::load_from_memory(&small).unwrap();
        assert_eq!((out.width(), out.height()), (256, 128));
        assert!(shrink(&png, 1080).is_err());
        assert!(shrink(b"not an image", 128).is_err());
    }

    #[test]
    fn source_stays_on_media_host() {
        assert!(is_plain_path("a/b-c_1.webp"));
        for bad in ["", "../x", "a/../x", "a//b", "a?b", "@evil.example/x", "a\\b", "%2e%2e/x"] {
            assert!(!is_plain_path(bad), "{bad}");
        }
        assert_eq!(
            srcset("https://media.kawa.homes/a.webp", 300).unwrap(),
            "/image/128/a.webp 128w, /image/256/a.webp 256w, https://media.kawa.homes/a.webp 300w"
        );
        assert_eq!(srcset("https://e.com/a.webp", 3000), None);
    }

    #[test]
    fn cache_stays_under_the_limit() {
        let t = Thumbnails::default();
        for i in 0..40 {
            t.put(i.to_string(), vec![0; 1024 * 1024].into());
        }
        let c = t.cache.lock().unwrap();
        assert!(c.size <= MAX_CACHE && c.entries.len() == c.order.len());
        assert!(c.entries.contains_key("39") && !c.entries.contains_key("0"));
    }
}
