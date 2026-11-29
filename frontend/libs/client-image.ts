import {
    isNavigationError, isRetryableUploadError, isTimeoutError, uploadErrorMessage, validateFileSizes, withRetry,
    RETRY_DELAYS_MS, type UploadFailure, type UploadProgress, type UploadReport,
} from './upload-limits'; // 相對路徑：vitest 沒設 @ alias
import { DEFAULT_IMAGE_COMPRESS, type ImageCompressConfig } from './image-config';

// 上傳前在瀏覽器端縮圖 + 轉 WebP,大幅縮小上傳流量與後端轉檔負擔。
// 長邊上限與品質由後端設定（image_client_max_edge / image_client_quality）下發,預設 2560px / q80。
// 這只是最佳化,不是信任邊界——後端 process_image 照樣 decode 驗證,送什麼都會被驗。
// 這裡產出的乾淨 WebP(長邊 ≤ image_client_max_edge)後端會原檔保留,這是唯一一次有損壓縮;
// 其他情況(jpeg/png/原檔)後端重編成 WebP(**不縮圖**,原尺寸照存)。
// 壓縮失敗會退回原檔交給後端,但回報 `compressFailed` —— 2026-11-29 Android 10 手機實測:
// 記憶體吃緊時連續壓縮失敗、默默改送數 MB 的原檔,行動網路上傳大檔中斷,整批跟著停。
// 小檔壓縮效益低,跳過以免多一次失真
const SKIP_BYTES = 512 * 1024;
// 第一次失敗後改用較小的長邊再試一次（2560 → 1920），需要的記憶體約剩 56%
const RETRY_EDGE_RATIO = 0.75;

/** 壓縮結果。`compressFailed` = 應該壓縮卻失敗、`file` 是原檔（跳過壓縮的 GIF / 小檔不算失敗）。 */
export type PreparedImage = { file: File; compressFailed: boolean };

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

/** 只讀圖檔尺寸：off-DOM 的 <img> 載入完成不會整張解碼，比 createImageBitmap 省得多。 */
function readImageSize(file: File): Promise<{ width: number; height: number }> {
    const url = URL.createObjectURL(file);
    const img = new Image();
    return new Promise<{ width: number; height: number }>((resolve, reject) => {
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => reject(new Error('瀏覽器無法讀取這個圖檔'));
        img.src = url;
    }).finally(() => URL.revokeObjectURL(url));
}

/** 以長邊 `edge` 縮圖並編碼一次；任何一步失敗都丟錯（由呼叫端決定重試或退回原檔）。 */
async function encodeOnce(
    file: File,
    size: { width: number; height: number },
    edge: number,
    quality: number,
): Promise<Blob> {
    const scale = Math.min(1, edge / Math.max(size.width, size.height));
    const canvas = document.createElement('canvas');
    let bitmap: ImageBitmap | undefined;
    try {
        // 解碼時就縮到目標尺寸：峰值記憶體是目標大小而非原圖（4000×2250 RGBA 就 36MB）。
        // 只指定長邊那一軸、另一軸由瀏覽器依比例算 —— 就算 resize 套在 EXIF 轉正之前，
        // 結果也只會「偏大」、下面 drawImage 再縮一次，不會被拉伸變形。
        // createImageBitmap 預設把 EXIF 方向烤進像素,直圖不會躺下
        const resize: ImageBitmapOptions = scale >= 1 ? {}
            : size.width >= size.height
                ? { resizeWidth: Math.round(size.width * scale), resizeQuality: 'high' }
                : { resizeHeight: Math.round(size.height * scale), resizeQuality: 'high' };
        bitmap = await createImageBitmap(file, resize);

        // 以 bitmap 的實際尺寸算輸出（不支援 resize 選項的瀏覽器會拿到原尺寸，在這裡縮）
        const s = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * s));
        canvas.height = Math.max(1, Math.round(bitmap.height * s));
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas 2d context unavailable');
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        bitmap = undefined; // 編碼前先放掉解碼結果

        let blob = await toBlob(canvas, 'image/webp', quality);
        if (!blob || blob.type !== 'image/webp') {
            // Safari 的 toBlob 不支援 webp(會默默回 png)。PNG 來源改出 png 保留透明度
            // (仍享縮圖效益),其他出 jpeg(後端會再轉 webp,等於兩次有損)
            blob = file.type === 'image/png'
                ? await toBlob(canvas, 'image/png', quality)
                : await toBlob(canvas, 'image/jpeg', quality);
        }
        if (!blob) throw new Error('canvas.toBlob returned null');
        return blob;
    } finally {
        bitmap?.close();
        // 立刻釋放 canvas 的 backing store，不等 GC：行動版 Chrome 的 canvas 記憶體很緊，
        // 逐張上傳時沒放掉的 canvas 會累積到後面的張數 getContext / toBlob 失敗
        canvas.width = 0;
        canvas.height = 0;
    }
}

/** 單張壓縮；GIF（canvas 只剩第一幀，動畫會壞）與小檔直接跳過。quality 為 1–100。 */
export async function compressImage(
    file: File,
    opts: { quality: number; maxEdge: number } = DEFAULT_IMAGE_COMPRESS,
): Promise<PreparedImage> {
    if (file.type === 'image/gif' || file.size <= SKIP_BYTES) return { file, compressFailed: false };
    const quality = opts.quality / 100; // canvas.toBlob 用 0–1

    let size: { width: number; height: number };
    try {
        size = await readImageSize(file);
    } catch (err) {
        console.warn(`compress: 讀不到 ${file.name} 的尺寸，改傳原檔`, err);
        return { file, compressFailed: true };
    }

    for (const edge of [opts.maxEdge, Math.round(opts.maxEdge * RETRY_EDGE_RATIO)]) {
        try {
            const blob = await encodeOnce(file, size, edge, quality);
            if (blob.size >= file.size) return { file, compressFailed: false };
            const ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }[blob.type] ?? 'webp';
            const base = file.name.replace(/\.[^.]+$/, '');
            return { file: new File([blob], `${base}.${ext}`, { type: blob.type }), compressFailed: false };
        } catch (err) {
            console.warn(`compress: ${file.name} 以長邊 ${edge}px 壓縮失敗`, err);
        }
    }
    return { file, compressFailed: true };
}

export interface UploadEachOptions<T> {
    upload: (file: File) => Promise<T>;
    onProgress: (progress: UploadProgress) => void;
    onUploaded: (result: T, index: number) => void;
    config?: ImageCompressConfig;
    /** 壓縮步驟（測試注入用，預設依 `config` 呼叫 `compressImage`） */
    prepare?: (file: File) => Promise<PreparedImage>;
    retryDelaysMs?: readonly number[];
}

/**
 * Pipeline 逐張上傳:上傳第 i 張的同時壓縮第 i+1 張(上傳等網路/後端時,瀏覽器
 * 正好做下一張的解碼/編碼),總時間 ≈ max(壓縮總時, 上傳總時) 而非兩者相加。
 * 順序保持(onUploaded 依 index 循序觸發)。
 *
 * **一張失敗不中斷整批**：網路類失敗先自動重試（`RETRY_DELAYS_MS`），仍失敗就記進
 * `failures` 繼續下一張，由呼叫端列出並讓使用者重試。唯一例外是**逾時**：Server Action
 * 一次只送一個、卡住的無法取消，後面每張都會排在它後面各等滿逾時，所以剩下的直接記為未送出。
 * config.enabled=false 時跳過壓縮,直接送原檔(後端仍會驗證;非乾淨 WebP 會轉檔)。
 */
export async function compressAndUploadEach<T>(files: File[], opts: UploadEachOptions<T>): Promise<UploadReport> {
    const config = opts.config ?? DEFAULT_IMAGE_COMPRESS;
    const prep = opts.prepare
        ?? ((f: File) => config.enabled ? compressImage(f, config) : Promise.resolve({ file: f, compressFailed: false }));
    const failures: UploadFailure[] = [];
    let uncompressed = 0;
    if (!files.length) return { failures, uncompressed };

    let pending = prep(files[0]);
    opts.onProgress({ phase: 'compress', current: 1, total: files.length });
    for (let i = 0; i < files.length; i++) {
        const prepared = await pending;
        if (i + 1 < files.length) pending = prep(files[i + 1]);
        const progress: UploadProgress = { phase: 'upload', current: i + 1, total: files.length };
        try {
            const sizeError = validateFileSizes([prepared.file]);
            if (sizeError) {
                const reason = prepared.compressFailed ? `壓縮失敗且原檔過大：${sizeError}` : sizeError;
                throw Object.assign(new Error(reason), { userMessage: reason });
            }
            opts.onProgress(progress);
            const result = await withRetry(
                () => opts.upload(prepared.file),
                isRetryableUploadError,
                opts.retryDelaysMs ?? RETRY_DELAYS_MS,
                (retry, err) => {
                    console.warn(`upload: ${files[i].name} 第 ${retry} 次重試`, err);
                    opts.onProgress({ ...progress, retry });
                },
            );
            if (prepared.compressFailed) uncompressed++;
            opts.onUploaded(result, i);
        } catch (err) {
            if (isNavigationError(err)) throw err;
            console.error(`upload: ${files[i].name} 失敗`, err);
            failures.push({ index: i, file: files[i], message: uploadErrorMessage(err) });
            if (isTimeoutError(err)) {
                for (let j = i + 1; j < files.length; j++) {
                    failures.push({ index: j, file: files[j], message: '前一張上傳逾時，這張沒有送出' });
                }
                break;
            }
        }
    }
    return { failures, uncompressed };
}
