use crate::{
    errors::{AppError, RequestError, SystemError},
    repositories::images::{self as images_repo, NewImage},
    state::AppState,
    structs::{
        auth::AuthenticatedUser,
        images::{ImagePlaceholder, ImageRecord, ImageStatus, ImageSummary},
        pagination::Paginated,
    },
};
use axum::extract::Multipart;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use image::{
    metadata::Orientation, DynamicImage, ImageDecoder, ImageError, ImageFormat, ImageReader, Limits,
};
use sqlx::{Pool, Postgres};
use std::{io::Cursor, sync::Arc};
use tokio::sync::Semaphore;

/// decode 階段的資源上限，擋 decode-bomb（小檔解壓成超大點陣）。
const MAX_DECODE_ALLOC: u64 = 128 * 1024 * 1024;
/// 單邊尺寸上限 = libwebp 編碼上限（16383），超過的圖在 decode 前就以 400 擋掉。
const MAX_DIMENSION: u32 = 16383;
/// 總像素上限（40MP ≈ RGBA 160MB），約束 decode 後色彩正規化的第二份緩衝，避免 1G RAM 上 OOM。
const MAX_PIXELS: u64 = 40_000_000;
/// 超過這個像素數的圖，轉 90 度前先縮一半（見 `upright`）。
const MAX_ROTATE_PIXELS: u64 = 25_000_000;
/// lossy WebP 預設品質（0-100）；設定缺失/無法解析時的 fallback。
const DEFAULT_WEBP_QUALITY: f32 = 80.0;
/// 原檔保留的長邊上限預設值；與 `image_client_max_edge` 的 migration 預設一致。
const DEFAULT_PASSTHROUGH_MAX_EDGE: u32 = 2560;
/// 原檔保留時允許出現的 RIFF chunk（白名單）：影像資料 + 透明度 + 色彩描述檔。
/// EXIF / XMP（metadata 洩漏）、ANIM / ANMF（動畫，維持舊行為壓成第一幀）與未知 chunk
/// （可藏任意 payload）一律不在其中，出現就走重編碼。
const PASSTHROUGH_CHUNKS: [&[u8; 4]; 5] = [b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ICCP"];
/// 同時處理（decode + encode）的圖片張數上限。
///
/// ⚠️ **這個值受記憶體限制，不是看 CPU 核心數，不要改成 `available_parallelism()`。**
/// 單張最壞情況（逼近 `MAX_PIXELS` 40MP）的峰值約 200MB 以上：decode 緩衝（上限 `MAX_DECODE_ALLOC`
/// 128MB）+ 色彩正規化的第二份緩衝 + WebP 輸出。生產 backend 的 `mem_limit` 是 320m
/// （`deploy/docker-compose.yml`），**同時兩張最壞情況的圖就可能被 OOM 殺掉**；換到核心更多但
/// 記憶體一樣的機器，照核心數放行只會把風險乘上去。正確的上限是
/// `min(核心數, 可用記憶體 / 單張峰值)`，在 320m 下第二項就是 1。
/// **要調高，先調高 `mem_limit`**（例如商家 instance 跑在大機器上），兩者是同一件事。
///
/// 排隊不會讓整批變快（總 CPU 工作量相同，1 核機上平行只是被 kernel 輪流切），但：
/// - 記憶體峰值固定一張份，而不是 N 張份
/// - 先到先完成，平均等待 (N+1)/2 張而不是每張都等滿 N 張
/// - 不會因為 N 張一起被拖慢而**全部**超過 60 秒 request timeout
/// - 跟 tokio worker 搶核心的 CPU 密集執行緒最多一條，處理圖片時整站 API 不會被拖得更慢
///
/// 在排隊的請求只多佔自己那份上傳原檔（≤ 全域 body 上限 10MB），decode 才是大頭。
const MAX_CONCURRENT_IMAGE_JOBS: usize = 1;

static IMAGE_JOBS: std::sync::LazyLock<Arc<Semaphore>> =
    std::sync::LazyLock::new(|| Arc::new(Semaphore::new(MAX_CONCURRENT_IMAGE_JOBS)));

/// 模糊預覽小圖的長邊 px。前端會放大 + 高斯模糊（`web-ui/runtime/image.tsx`）；
/// 16px 的 WebP 約 100–200 bytes，base64 後隨 blog 內文 JSON 一起下發仍可忽略。
const BLUR_MAX_EDGE: u32 = 16;
/// 模糊預覽小圖的 WebP 品質；反正要被模糊，壓低省 bytes。
const BLUR_WEBP_QUALITY: f32 = 50.0;

#[derive(Debug)]
pub struct ProcessedImage {
    pub bytes: Vec<u8>,
    pub ext: &'static str,
    pub placeholder: ImagePlaceholder,
}

/// 帶資源上限的 decode；非圖片、損毀、單邊超限 → `InvalidContent`（400）。
/// 一併回傳 EXIF 的拍攝方向；**像素還沒轉**，由 `upright` 處理。
fn decode_limited(
    data: &[u8],
) -> Result<(DynamicImage, Option<ImageFormat>, Orientation), AppError> {
    let mut reader = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .map_err(|e| RequestError::InvalidContent(format!("無法辨識圖片格式: {e}")))?;
    let format = reader.format();

    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_DECODE_ALLOC);
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    reader.limits(limits.clone());

    let invalid = |e: ImageError| RequestError::InvalidContent(format!("不是有效的圖片: {e}"));
    let mut decoder = reader.into_decoder().map_err(invalid)?;
    // 輸出緩衝也要算進 max_alloc：`ImageReader::decode` 會做這兩步，`into_decoder` 不會
    limits.reserve(decoder.total_bytes()).map_err(invalid)?;
    decoder.set_limits(limits).map_err(invalid)?;
    // 方向讀不出來（EXIF 損毀）就當作不用轉，不擋上傳
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let img = DynamicImage::from_decoder(decoder).map_err(invalid)?;
    Ok((img, format, orientation))
}

/// 依 EXIF 方向把像素轉正。重編碼會丟掉 EXIF，不先轉的話手機直拍的照片會躺著。
///
/// 轉 90 度要另配一份同樣大的緩衝，太大的圖先縮一半，免得兩份加起來逼近 mem_limit。
fn upright(mut img: DynamicImage, orientation: Orientation) -> DynamicImage {
    let swaps_axes = matches!(
        orientation,
        Orientation::Rotate90
            | Orientation::Rotate270
            | Orientation::Rotate90FlipH
            | Orientation::Rotate270FlipH
    );
    if swaps_axes && u64::from(img.width()) * u64::from(img.height()) > MAX_ROTATE_PIXELS {
        img = img.thumbnail(img.width() / 2, img.height() / 2);
    }
    img.apply_orientation(orientation);
    img
}

/// 原圖寬高 + 長邊 `BLUR_MAX_EDGE` 的 WebP data URL（GIF 取第一幀）。
/// 小圖編碼失敗不擋上傳：`blur_data_url` 為 None，前端退回無 placeholder。
fn make_placeholder(img: &DynamicImage) -> ImagePlaceholder {
    let thumb = img.thumbnail(BLUR_MAX_EDGE, BLUR_MAX_EDGE);
    let (w, h) = (thumb.width(), thumb.height());
    let encoded = if thumb.color().has_alpha() {
        webp::Encoder::from_rgba(&thumb.to_rgba8(), w, h).encode_simple(false, BLUR_WEBP_QUALITY)
    } else {
        webp::Encoder::from_rgb(&thumb.to_rgb8(), w, h).encode_simple(false, BLUR_WEBP_QUALITY)
    };
    let blur_data_url = match encoded {
        Ok(webp) => Some(format!("data:image/webp;base64,{}", BASE64.encode(&*webp))),
        Err(e) => {
            tracing::warn!("模糊預覽 WebP 編碼失敗: {e:?}");
            None
        }
    };
    // 單邊已被 MAX_DIMENSION（16383）擋住，轉 i32 不會溢位
    ImagePlaceholder {
        width: img.width() as i32,
        height: img.height() as i32,
        blur_data_url,
    }
}

/// WebP 的 RIFF 結構是否乾淨到可以原檔保留：RIFF 長度與實際 bytes 完全吻合（無尾端夾帶），
/// 且每個 chunk 都在 `PASSTHROUGH_CHUNKS` 白名單內。任何解析不過一律回 false（交給重編碼）。
fn is_clean_webp(data: &[u8]) -> bool {
    if data.len() < 12 || &data[0..4] != b"RIFF" || &data[8..12] != b"WEBP" {
        return false;
    }
    let riff_len = u32::from_le_bytes([data[4], data[5], data[6], data[7]]) as usize;
    if riff_len.checked_add(8) != Some(data.len()) {
        return false;
    }
    let mut pos = 12;
    while pos < data.len() {
        let Some(header) = data.get(pos..pos + 8) else {
            return false;
        };
        if !PASSTHROUGH_CHUNKS.iter().any(|c| &header[0..4] == *c) {
            return false;
        }
        let size = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        // chunk payload 補齊到偶數長度
        let Some(next) = size
            .checked_add(size & 1)
            .and_then(|s| s.checked_add(pos + 8))
        else {
            return false;
        };
        if next > data.len() {
            return false;
        }
        pos = next;
    }
    true
}

/// 驗證 bytes 確實是可解碼的圖片，並轉成 lossy WebP（或在安全時保留原檔）。
///
/// - 用 `image` crate 實際 decode 一次 = 最強的「真的是圖片」驗證（不是只看副檔名/magic bytes）。
/// - 非圖片、損毀、尺寸/像素超限 → `InvalidContent`（400），不會存進磁碟
///   （總像素上限 `MAX_PIXELS` 不套用在 GIF，GIF 只受單邊與 decode 記憶體上限限制）。
/// - GIF 例外：decode 驗證後保留原檔（重編碼只會取第一幀，動畫會被毀掉）。
/// - 已是 WebP、長邊 ≤ `passthrough_max_edge` 且 RIFF 結構乾淨（`is_clean_webp`）→ 保留原檔。
///   這是前端壓縮過的常態路徑：避免二次有損壓縮，也省掉最吃 CPU 的 encode。
/// - 其餘重編碼為 lossy WebP；libwebp encoder 僅收 RGB8 / RGBA8，故先依有無 alpha 正規化色彩型別。
/// - 重編碼前依 EXIF 方向把像素轉正（`upright`）。
/// - 重編碼順帶剝除 EXIF 等 metadata（保留原檔的路徑則由白名單保證不帶 metadata）。
/// - `quality`（0–100）為重編碼品質，由 caller 從 `app_settings.image_webp_quality` 傳入；
///   `passthrough_max_edge` 從 `app_settings.image_client_max_edge` 傳入（與前端縮圖上限同一個值）。
/// - 順手產生模糊預覽（`placeholder`），圖已 decode 在手，成本只剩一次縮圖。
///
/// CPU 密集（decode + encode 可達秒級），caller 必須包在 `spawn_blocking` 執行。
pub fn process_image(
    data: &[u8],
    quality: f32,
    passthrough_max_edge: u32,
) -> Result<ProcessedImage, AppError> {
    let (img, format, orientation) = decode_limited(data)?;

    // GIF 可能是動畫，重編碼會只剩第一幀；decode 已驗證合法，原檔直接保留
    if format == Some(ImageFormat::Gif) {
        return Ok(ProcessedImage {
            bytes: data.to_vec(),
            ext: "gif",
            placeholder: make_placeholder(&img),
        });
    }

    let (w, h) = (img.width(), img.height());
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err(RequestError::InvalidContent(format!("圖片像素過大: {w}x{h}")).into());
    }
    let img = upright(img, orientation);
    let (w, h) = (img.width(), img.height());

    let placeholder = make_placeholder(&img);
    if format == Some(ImageFormat::WebP) && w.max(h) <= passthrough_max_edge && is_clean_webp(data)
    {
        return Ok(ProcessedImage {
            bytes: data.to_vec(),
            ext: "webp",
            placeholder,
        });
    }

    let quality = quality.clamp(1.0, 100.0);
    let webp = if img.color().has_alpha() {
        webp::Encoder::from_rgba(&img.into_rgba8(), w, h).encode_simple(false, quality)
    } else {
        webp::Encoder::from_rgb(&img.into_rgb8(), w, h).encode_simple(false, quality)
    }
    .map_err(|e| SystemError::Internal(format!("WebP 編碼失敗: {e:?}")))?;

    Ok(ProcessedImage {
        bytes: webp.to_vec(),
        ext: "webp",
        placeholder,
    })
}

/// 分頁列表。`status` 不給 = 全部；給了不認得的值回 422，不靜默回空清單。
pub async fn list(
    pool: &Pool<Postgres>,
    owner_id: Option<i64>,
    status: Option<&str>,
    limit: i64,
    offset: i64,
) -> Result<Paginated<ImageRecord>, AppError> {
    let status = status
        .map(|s| {
            ImageStatus::parse(s)
                .ok_or_else(|| crate::errors::unprocessable(format!("未知的圖片狀態: {s}")))
        })
        .transpose()?;
    images_repo::list(pool, status, owner_id, limit, offset).await
}

pub async fn summary(
    pool: &Pool<Postgres>,
    owner_id: Option<i64>,
) -> Result<ImageSummary, AppError> {
    images_repo::summary(pool, owner_id).await
}

pub async fn cleanup_unused_images(state: &AppState) {
    let pool = state.get_pool();
    let storage = state.get_storage();
    let records = match images_repo::take_old_unused_images(pool).await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!("cleanup_unused_images db error: {:?}", e);
            return;
        }
    };
    for r in &records {
        if let Err(e) = storage.delete(&r.storage_key).await {
            tracing::error!(
                "cleanup_unused_images storage delete failed {}: {}",
                r.storage_key,
                e
            );
        }
    }
}

/// 刪圖。**擁有者檢查在這裡**（不是 route）：`require_owner` 對非擁有者回 404，
/// 那是業務規則的一部分，跟「刪 DB 再刪檔」是同一個決策；留在 route 會讓每個
/// 呼叫端各自記得先查一次 owner，漏掉沒有任何徵兆。
pub async fn delete_image(
    state: &AppState,
    actor: &AuthenticatedUser,
    id: i32,
) -> Result<(), AppError> {
    let pool = state.get_pool();
    let storage = state.get_storage();
    actor.require_owner(images_repo::get_owner(pool, id).await?)?;
    let storage_key = images_repo::delete_image_by_id(pool, id).await?;
    if let Err(e) = storage.delete(&storage_key).await {
        tracing::error!("storage delete failed for key {}: {}", storage_key, e);
    }
    Ok(())
}

/// 單檔上傳：取 multipart 第一個檔案欄位，驗證+轉檔+落地+寫 DB，回傳該筆記錄。
///
/// 前端一律「一張一請求」（client 端壓縮 pipeline），故不再迴圈收多檔：
/// 較小的 request body 避開 Cloudflare HTTP/3 大 POST 卡死，且每檔獨立成功/失敗，
/// 不會有「批次中一檔壞掉、其餘已落地變孤兒」的髒狀態。
pub async fn upload_image(
    state: &AppState,
    owner_id: Option<i64>,
    mut multipart: Multipart,
) -> Result<ImageRecord, AppError> {
    let pool = state.get_pool();
    let storage = state.get_storage();
    let settings = state.get_settings();
    let base_url = settings
        .get("upload_base_url")
        .unwrap_or_else(|| "https://media.kawa.homes".to_string());
    let base_url = base_url.as_str();
    // PATCH 端已驗證 1–100；此處仍給 fallback，避免舊資料/缺 key 時炸掉
    let quality = settings
        .get("image_webp_quality")
        .and_then(|v| v.parse::<f32>().ok())
        .unwrap_or(DEFAULT_WEBP_QUALITY);
    // 與前端縮圖上限同值：前端縮過的 WebP 長邊必 ≤ 此值，後端才會原檔保留不重編
    let passthrough_max_edge = settings
        .get("image_client_max_edge")
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(DEFAULT_PASSTHROUGH_MAX_EDGE);

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| RequestError::MultipartError(e.into()))?
    {
        // 只處理檔案欄位，跳過表單文字欄位
        if field.file_name().is_none() {
            continue;
        }

        // 先整份讀進記憶體（受全域 RequestBodyLimit 10MB 保護），才能 decode 驗證 + 轉檔
        let data = field
            .bytes()
            .await
            .map_err(|e| RequestError::MultipartError(e.into()))?;

        // 先排隊（見 `MAX_CONCURRENT_IMAGE_JOBS`）。permit **move 進 blocking 閉包**、處理完才釋放：
        // 如果留在這個 async 函式裡，client 斷線或 60 秒 timeout 讓這個 future 被 drop 時 permit 會
        // 跟著放掉，但 blocking 執行緒還在 decode —— 下一張就會在它還沒結束時開始，上限形同虛設。
        let permit = IMAGE_JOBS
            .clone()
            .acquire_owned()
            .await
            .map_err(|e| SystemError::Internal(format!("圖片處理佇列已關閉: {e}")))?;
        // CPU 密集的 decode + encode 走 spawn_blocking，不卡住 tokio worker（1 核機上會凍結全站）
        let processed = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            process_image(&data, quality, passthrough_max_edge)
        })
        .await
        .map_err(|e| SystemError::Internal(format!("圖片處理任務失敗: {e}")))??;

        // 寫檔失敗是伺服器故障（磁碟滿/權限），回 500 而非 4xx
        let (storage_key, url) = storage
            .upload(&processed.bytes, processed.ext, base_url)
            .await
            .map_err(|e| SystemError::Internal(format!("儲存圖片失敗: {e}")))?;
        let p = &processed.placeholder;
        let inserted = images_repo::insert_image(
            pool,
            NewImage {
                storage_key: &storage_key,
                url: &url,
                owner_id,
                width: p.width,
                height: p.height,
                blur_data_url: p.blur_data_url.as_deref(),
                // ≤ 全域 body 上限 10MB，轉 i64 不會溢位
                size_bytes: processed.bytes.len() as i64,
            },
        )
        .await;
        // 清理排程照 images 表刪檔，沒有對應列的檔案永遠不會被清掉，只能在這裡收
        if inserted.is_err() {
            if let Err(e) = storage.delete(&storage_key).await {
                tracing::error!("寫入 DB 失敗後刪檔也失敗，留下孤兒檔 {storage_key}: {e}");
            }
        }
        return inserted;
    }

    Err(RequestError::InvalidContent("no file provided".into()).into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::DynamicImage;

    fn make_png(w: u32, h: u32, alpha: bool) -> Vec<u8> {
        let img = if alpha {
            DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
                w,
                h,
                image::Rgba([200, 50, 50, 128]),
            ))
        } else {
            DynamicImage::ImageRgb8(image::RgbImage::from_pixel(w, h, image::Rgb([200, 50, 50])))
        };
        let mut buf = Vec::new();
        img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
            .unwrap();
        buf
    }

    #[test]
    fn valid_png_becomes_webp() {
        for alpha in [false, true] {
            let processed = process_image(
                &make_png(4, 4, alpha),
                DEFAULT_WEBP_QUALITY,
                DEFAULT_PASSTHROUGH_MAX_EDGE,
            )
            .unwrap();
            assert_eq!(processed.ext, "webp", "alpha={alpha}");
            // RIFF....WEBP 檔頭確認確實編成 WebP
            assert_eq!(&processed.bytes[0..4], b"RIFF", "alpha={alpha}");
            assert_eq!(&processed.bytes[8..12], b"WEBP", "alpha={alpha}");
            // 且輸出可被重新解碼回圖片
            assert!(
                image::load_from_memory(&processed.bytes).is_ok(),
                "alpha={alpha}"
            );
        }
    }

    #[test]
    fn gif_is_kept_as_original() {
        let img =
            DynamicImage::ImageRgb8(image::RgbImage::from_pixel(4, 4, image::Rgb([10, 20, 30])));
        let mut gif = Vec::new();
        img.write_to(&mut Cursor::new(&mut gif), ImageFormat::Gif)
            .unwrap();

        let processed =
            process_image(&gif, DEFAULT_WEBP_QUALITY, DEFAULT_PASSTHROUGH_MAX_EDGE).unwrap();
        assert_eq!(processed.ext, "gif");
        assert_eq!(processed.bytes, gif); // 原檔 byte-for-byte 保留（動畫不被壓平）
    }

    /// 左半紅、右半藍的 JPEG，帶 EXIF 方向（`orientation` 為 EXIF 規格的 1–8）
    fn jpeg_with_orientation(w: u32, h: u32, orientation: u8) -> Vec<u8> {
        let img = image::RgbImage::from_fn(w, h, |x, _| {
            image::Rgb(if x < w / 2 {
                [220, 20, 20]
            } else {
                [20, 20, 220]
            })
        });
        let mut jpeg = Vec::new();
        DynamicImage::ImageRgb8(img)
            .write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg)
            .unwrap();
        // APP1：little-endian TIFF，IFD0 只有一筆 0x0112（Orientation, SHORT）
        let mut exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
        exif.extend_from_slice(&[orientation, 0, 0, 0, 0, 0, 0, 0]);
        let mut out = jpeg[..2].to_vec();
        out.extend_from_slice(&[0xff, 0xe1]);
        out.extend_from_slice(&(exif.len() as u16 + 2).to_be_bytes());
        out.extend_from_slice(&exif);
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    #[test]
    fn exif_orientation_is_applied_before_it_is_stripped() {
        // 6 = 顯示時要順時針轉 90 度：左邊（紅）會跑到上面
        let processed = process_image(
            &jpeg_with_orientation(64, 32, 6),
            DEFAULT_WEBP_QUALITY,
            DEFAULT_PASSTHROUGH_MAX_EDGE,
        )
        .unwrap();
        let p = &processed.placeholder;
        assert_eq!((p.width, p.height), (32, 64));
        assert_eq!(blur_dimensions(p), (BLUR_MAX_EDGE / 2, BLUR_MAX_EDGE));

        let out = image::load_from_memory(&processed.bytes).unwrap().to_rgb8();
        assert_eq!(out.dimensions(), (32, 64));
        let (top, bottom) = (out.get_pixel(16, 8), out.get_pixel(16, 56));
        assert!(top[0] > 150 && top[2] < 100, "上半是紅的: {top:?}");
        assert!(bottom[2] > 150 && bottom[0] < 100, "下半是藍的: {bottom:?}");
    }

    #[test]
    fn huge_image_is_halved_before_rotating() {
        let img = DynamicImage::ImageLuma8(image::GrayImage::new(6000, 5000));
        let turned = upright(img.clone(), Orientation::Rotate90);
        assert_eq!((turned.width(), turned.height()), (2500, 3000));
        let kept = upright(img, Orientation::NoTransforms);
        assert_eq!((kept.width(), kept.height()), (6000, 5000));
    }

    /// 解開 data URL，回傳小圖的 (寬, 高)
    fn blur_dimensions(p: &ImagePlaceholder) -> (u32, u32) {
        let url = p.blur_data_url.as_deref().expect("應有模糊預覽");
        let b64 = url
            .strip_prefix("data:image/webp;base64,")
            .expect("data URL 前綴");
        let img = image::load_from_memory(&BASE64.decode(b64).unwrap()).unwrap();
        (img.width(), img.height())
    }

    #[test]
    fn placeholder_keeps_original_size_and_aspect() {
        for alpha in [false, true] {
            let processed = process_image(
                &make_png(400, 100, alpha),
                DEFAULT_WEBP_QUALITY,
                DEFAULT_PASSTHROUGH_MAX_EDGE,
            )
            .unwrap();
            let p = &processed.placeholder;
            assert_eq!((p.width, p.height), (400, 100), "alpha={alpha}");
            // 長邊縮到 BLUR_MAX_EDGE，比例維持 4:1
            assert_eq!(
                blur_dimensions(p),
                (BLUR_MAX_EDGE, BLUR_MAX_EDGE / 4),
                "alpha={alpha}"
            );
        }
    }

    #[test]
    fn gif_gets_placeholder_from_first_frame() {
        let img = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            30,
            60,
            image::Rgb([10, 20, 30]),
        ));
        let mut gif = Vec::new();
        img.write_to(&mut Cursor::new(&mut gif), ImageFormat::Gif)
            .unwrap();

        let p = process_image(&gif, DEFAULT_WEBP_QUALITY, DEFAULT_PASSTHROUGH_MAX_EDGE)
            .unwrap()
            .placeholder;
        assert_eq!((p.width, p.height), (30, 60));
        assert_eq!(blur_dimensions(&p), (BLUR_MAX_EDGE / 2, BLUR_MAX_EDGE));
    }

    #[test]
    fn non_image_bytes_are_rejected() {
        let err = process_image(
            b"this is definitely not an image",
            DEFAULT_WEBP_QUALITY,
            DEFAULT_PASSTHROUGH_MAX_EDGE,
        )
        .unwrap_err();
        assert!(matches!(
            err,
            AppError::RequestError(RequestError::InvalidContent(_))
        ));
    }

    #[test]
    fn truncated_image_is_rejected() {
        let mut png = make_png(8, 8, false);
        png.truncate(png.len() / 2); // 砍半 = 損毀
        let err =
            process_image(&png, DEFAULT_WEBP_QUALITY, DEFAULT_PASSTHROUGH_MAX_EDGE).unwrap_err();
        assert!(matches!(
            err,
            AppError::RequestError(RequestError::InvalidContent(_))
        ));
    }

    #[test]
    fn oversized_dimension_is_rejected() {
        // 寬 > 16383（libwebp 上限），decode 階段就該以 400 擋下,而不是編碼時 500
        let err = process_image(
            &make_png(MAX_DIMENSION + 1, 1, false),
            DEFAULT_WEBP_QUALITY,
            DEFAULT_PASSTHROUGH_MAX_EDGE,
        )
        .unwrap_err();
        assert!(matches!(
            err,
            AppError::RequestError(RequestError::InvalidContent(_))
        ));
    }

    /// 漸層（非純色）lossy WebP，確保不同品質重編碼出來的 bytes 一定不同
    fn make_webp(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbImage::from_fn(w, h, |x, y| {
            image::Rgb([(x * 30) as u8, (y * 60) as u8, 100])
        });
        webp::Encoder::from_rgb(&img, w, h).encode(95.0).to_vec()
    }

    /// 以給定 chunk 組出 RIFF/WEBP 容器（payload 奇數長度補 0）
    fn riff(chunks: &[(&[u8; 4], &[u8])]) -> Vec<u8> {
        let mut body = b"WEBP".to_vec();
        for (fourcc, payload) in chunks {
            body.extend_from_slice(*fourcc);
            body.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            body.extend_from_slice(payload);
            if payload.len() % 2 == 1 {
                body.push(0);
            }
        }
        let mut out = b"RIFF".to_vec();
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&body);
        out
    }

    /// simple 格式 WebP 的 VP8 chunk payload
    fn vp8_payload(simple: &[u8]) -> &[u8] {
        assert_eq!(&simple[12..16], b"VP8 ");
        let size = u32::from_le_bytes(simple[16..20].try_into().unwrap()) as usize;
        &simple[20..20 + size]
    }

    /// VP8X（extended 格式）header payload：flags + 3 bytes 保留 + 畫布寬高減一（各 24-bit LE）
    fn vp8x(flags: u8, w: u32, h: u32) -> Vec<u8> {
        let mut p = vec![flags, 0, 0, 0];
        p.extend_from_slice(&(w - 1).to_le_bytes()[..3]);
        p.extend_from_slice(&(h - 1).to_le_bytes()[..3]);
        p
    }

    #[test]
    fn clean_webp_is_kept_as_original() {
        let webp = make_webp(8, 4);
        let processed =
            process_image(&webp, DEFAULT_WEBP_QUALITY, DEFAULT_PASSTHROUGH_MAX_EDGE).unwrap();
        assert_eq!(processed.ext, "webp");
        assert_eq!(processed.bytes, webp); // 不二次有損壓縮
        assert_eq!(
            (processed.placeholder.width, processed.placeholder.height),
            (8, 4)
        );
    }

    #[test]
    fn webp_over_max_edge_is_reencoded() {
        let webp = make_webp(8, 4);
        let processed = process_image(&webp, 10.0, 4).unwrap();
        assert_eq!(processed.ext, "webp");
        assert_ne!(processed.bytes, webp);
    }

    #[test]
    fn webp_with_exif_is_reencoded() {
        let simple = make_webp(8, 4);
        let with_exif = riff(&[
            (b"VP8X", &vp8x(0x08, 8, 4)), // 0x08 = EXIF flag
            (b"VP8 ", vp8_payload(&simple)),
            (b"EXIF", b"Exif\0\0GPS-would-be-here"),
        ]);
        assert!(
            image::load_from_memory(&with_exif).is_ok(),
            "測試素材本身要是合法 WebP"
        );

        let processed = process_image(
            &with_exif,
            DEFAULT_WEBP_QUALITY,
            DEFAULT_PASSTHROUGH_MAX_EDGE,
        )
        .unwrap();
        assert_eq!(processed.ext, "webp");
        assert!(
            !processed.bytes.windows(4).any(|w| w == b"EXIF"),
            "EXIF 應被重編碼剝掉"
        );
        assert!(is_clean_webp(&processed.bytes));
    }

    #[test]
    fn clean_webp_check_rejects_unsafe_structure() {
        let simple = make_webp(8, 4);
        let vp8 = vp8_payload(&simple);
        assert!(is_clean_webp(&simple));
        // ICCP 在白名單內；奇數長度 payload 的補位要算對
        assert!(is_clean_webp(&riff(&[
            (b"VP8X", &vp8x(0x20, 8, 4)),
            (b"ICCP", b"odd"),
            (b"VP8 ", vp8)
        ])));

        let mut trailing = simple.clone();
        trailing.extend_from_slice(b"<html>"); // RIFF 長度之外夾帶資料
        assert!(!is_clean_webp(&trailing));
        assert!(!is_clean_webp(&riff(&[
            (b"VP8 ", vp8),
            (b"XMP ", b"<x:xmpmeta/>")
        ])));
        assert!(!is_clean_webp(&riff(&[
            (b"VP8 ", vp8),
            (b"ZZZZ", b"anything")
        ])));
        assert!(!is_clean_webp(&riff(&[
            (b"VP8X", &vp8x(0x02, 8, 4)),
            (b"ANIM", &[0; 6])
        ])));

        let mut truncated = riff(&[(b"VP8 ", vp8)]);
        truncated.truncate(truncated.len() - 1);
        let len = (truncated.len() - 8) as u32; // RIFF 長度對得上，但 chunk 宣稱的長度超出檔尾
        truncated[4..8].copy_from_slice(&len.to_le_bytes());
        assert!(!is_clean_webp(&truncated));

        assert!(!is_clean_webp(&make_png(4, 4, false)));
    }
}
