//! 縮圖：`/image/{寬}/{media 上的路徑}`。
//! 來源網域固定，網址只帶路徑，不會被當成代抓任意網站的工具。

use crate::{asset, Shared};
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Redirect, Response};
use image::{ImageReader, Limits};
use std::collections::{HashMap, VecDeque};
use std::io::Cursor;
use std::sync::{Arc, Mutex};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio::task::JoinHandle;

/// 與 `web-ui/runtime/image.tsx` 的 WIDTHS、MEDIA 一致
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
    jobs: Arc<Semaphore>,
}

impl Default for Thumbnails {
    fn default() -> Self {
        Self {
            cache: Mutex::default(),
            jobs: Arc::new(Semaphore::new(1)),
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

fn open(source: &[u8]) -> Result<ImageReader<Cursor<&[u8]>>, String> {
    ImageReader::new(Cursor::new(source))
        .with_guessed_format()
        .map_err(|e| e.to_string())
}

fn shrink(source: &[u8], width: u32) -> Result<Vec<u8>, String> {
    // 只讀檔頭就知道要不要縮，不必整張解開
    let (original, _) = open(source)?.into_dimensions().map_err(|e| e.to_string())?;
    if original <= width {
        return Err("原圖就不比要的大".into());
    }
    let mut reader = open(source)?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let img = reader.decode().map_err(|e| e.to_string())?;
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

/// 名額跟著工作走，做完才放。背景工作不會因為訪客斷線而停，
/// 名額留在請求那邊的話，斷線就會放下一張進來、同時解開好幾張大圖
fn in_background<T: Send + 'static>(job: OwnedSemaphorePermit, work: impl FnOnce() -> T + Send + 'static) -> JoinHandle<T> {
    tokio::task::spawn_blocking(move || {
        let _job = job;
        work()
    })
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
    let job = app.thumbnails.jobs.clone().acquire_owned().await.expect("名額不會關閉");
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
        let (app, key) = (app.clone(), key.clone());
        in_background(job, move || {
            let made = shrink(&bytes, width).map(Arc::<[u8]>::from);
            drop(bytes);
            release_memory();
            // 在這裡存：訪客中途走了，做好的也留給下一個人
            if let Ok(body) = &made {
                app.thumbnails.put(key, body.clone());
            }
            made
        })
        .await
        .map_err(|e| e.to_string())?
    };
    match made.await {
        Ok(body) => asset("image/webp", body.to_vec()).into_response(),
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

    #[tokio::test]
    async fn slot_is_held_until_the_work_is_done() {
        let t = Thumbnails::default();
        let (finish, wait) = std::sync::mpsc::channel::<()>();
        let job = t.jobs.clone().acquire_owned().await.unwrap();
        // 訪客斷線 = 等結果的那一端被丟掉
        drop(in_background(job, move || wait.recv()));
        assert!(t.jobs.try_acquire().is_err(), "工作還在跑，名額不能放出去");
        finish.send(()).unwrap();
        let next = tokio::time::timeout(std::time::Duration::from_secs(5), t.jobs.acquire());
        assert!(next.await.is_ok(), "做完要把名額還回來");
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
