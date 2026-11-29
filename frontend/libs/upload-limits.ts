import type { ActionResult } from '@/libs/api-error';

// 單檔大小上限,對齊 server 端的三道：backend RequestBodyLimitLayer、nginx
// client_max_body_size 10m、Next server action bodySizeLimit 10mb —— **三者現在都是
// 10*1024*1024**（後端曾是 decimal 的 10*1000*1000，落在兩者之間的檔案會由 nginx 放行、
// 後端才 413,已對齊,見 deploy/nginx/nginx.conf 的 client_max_body_size 註解）。
// 多圖走「一張一請求」逐張上傳(part 數最少避開 WAF 誤殺、後端單張處理遠低於 30 秒逾時),
// 所以請求上限=單檔上限;預留 multipart 邊界/標頭開銷,取 9.5MB。
export const MAX_UPLOAD_FILE_BYTES = 9_500_000;

// 瀏覽器端整體逾時:傳輸層卡死(如 QUIC 上傳停滯)時讓請求明確失敗,而非無限 pending
const UPLOAD_TIMEOUT_MS = 90_000;
const TIMEOUT_MARK = 'upload-timeout';

/** 網路類失敗的自動重試間隔（次數 = 長度）。逾時與 4xx 不重試，見 `isRetryableUploadError`。 */
export const RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000];

/** 上傳錯誤身上可能帶的欄位（各來源各自掛上去，`uploadErrorMessage` / `isRetryableUploadError` 依此分流）。 */
type UploadErrorShape = {
    /** 已是給人看的完整訊息（送出前就擋下的，例如單檔超限） */
    userMessage?: string;
    mark?: string;
    /** `'server'` = Server Action 有回應、但回的是失敗（`unwrapUpload` 轉的）；沒有 = action 呼叫本身丟錯 */
    source?: 'server';
    status?: number;
    serverMessage?: string;
    digest?: string;
};

const shape = (err: unknown): UploadErrorShape => (err ?? {}) as UploadErrorShape;

/** 包住單張上傳,逾時丟帶記號的錯誤(底層請求無法取消,但 UI 能脫身重試)。 */
export function withUploadTimeout<T>(promise: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(Object.assign(new Error('upload timeout'), { mark: TIMEOUT_MARK }));
        }, UPLOAD_TIMEOUT_MS);
        promise.then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

/**
 * `uploadImage` 回的是 `ActionResult`，失敗結果在這裡轉回錯誤，帶著 status / 後端訊息交給
 * `uploadErrorMessage`。標 `source: 'server'`，和「action 呼叫本身丟錯（沒送到 / 沒拿到回應）」區分。
 */
export async function unwrapUpload<T>(pending: Promise<ActionResult<T>>): Promise<T> {
    const res = await pending;
    if (res.ok) return res.data;
    throw Object.assign(new Error(res.message ?? 'upload failed'), {
        source: 'server' as const, status: res.status, serverMessage: res.message,
    });
}

export function isTimeoutError(err: unknown): boolean {
    return shape(err).mark === TIMEOUT_MARK;
}

/** 401 時 Server Action 丟的是 Next 的導頁，必須重丟讓它生效，不能當成上傳失敗吞掉。 */
export function isNavigationError(err: unknown): boolean {
    const digest = shape(err).digest;
    return typeof digest === 'string' && (digest.startsWith('NEXT_REDIRECT') || digest === 'NEXT_NOT_FOUND');
}

/**
 * 值得自動重試的失敗：action 呼叫本身丟錯（網路中斷，請求沒到 origin —— 2026-11-29 手機行動網路
 * 實際發生的就是這種）、或後端 5xx / 後端連不上。**逾時不重試**：Server Action 一次只送一個且無法取消，
 * 卡住的那個還佔著佇列，重試只會排在它後面再等一輪。4xx（壞圖、超限）重試也不會變。
 */
export function isRetryableUploadError(err: unknown): boolean {
    const e = shape(err);
    if (e.userMessage || e.mark === TIMEOUT_MARK || isNavigationError(err)) return false;
    if (e.source === 'server') return e.status === undefined || e.status >= 500;
    return true;
}

/** 失敗時依 `delaysMs` 間隔重試，`shouldRetry` 為 false 或次數用完就丟出最後一個錯誤。 */
export async function withRetry<T>(
    fn: () => Promise<T>,
    shouldRetry: (err: unknown) => boolean,
    delaysMs: readonly number[] = RETRY_DELAYS_MS,
    onRetry?: (attempt: number, err: unknown) => void,
): Promise<T> {
    for (let attempt = 0; ; attempt++) {
        try {
            return await fn();
        } catch (err) {
            if (attempt >= delaysMs.length || !shouldRetry(err)) throw err;
            onRetry?.(attempt + 1, err);
            await new Promise(resolve => setTimeout(resolve, delaysMs[attempt]));
        }
    }
}

function formatMB(bytes: number): string {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 上傳流程的階段進度（compress = 前端壓縮、upload = 逐張上傳；retry = 該張第幾次重試）。 */
export type UploadProgress = { phase: 'compress' | 'upload'; current: number; total: number; retry?: number };

/** 上傳鈕的進行中文案。 */
export function uploadProgressLabel(p: UploadProgress | null): string {
    if (!p) return '上傳中...';
    const label = p.phase === 'compress' ? '處理圖片' : '上傳中';
    const count = p.total > 1 ? ` (${p.current}/${p.total})` : '';
    const retry = p.retry ? `，重試 ${p.retry}` : '';
    return `${label}${count}${retry}...`;
}

/** 找出單檔就超過上限的圖片（壓縮後仍超限＝大 GIF / 解不開的檔），回錯誤訊息；沒有回 null。 */
export function validateFileSizes(files: File[]): string | null {
    const over = files.filter(f => f.size > MAX_UPLOAD_FILE_BYTES);
    if (!over.length) return null;
    const names = over.slice(0, 3).map(f => `${f.name}（${formatMB(f.size)}）`).join('、');
    const suffix = over.length > 3 ? ` 等 ${over.length} 張` : '';
    return `${names}${suffix} 超過單檔上限 ${formatMB(MAX_UPLOAD_FILE_BYTES)}，請改選較小的圖片`;
}

/** 單張上傳失敗時依錯誤型態給使用者看得懂的原因。 */
export function uploadErrorMessage(err: unknown): string {
    const e = shape(err);
    if (e.userMessage) return e.userMessage;
    if (e.mark === TIMEOUT_MARK) return '上傳逾時（網路可能中斷）';
    if (e.source === 'server') {
        if (e.status === 413) return '超過伺服器的大小限制';
        // 後端 4xx 的 message 本來就是給人看的原因（「不是有效的圖片」「圖片像素過大」）
        if (e.serverMessage) return e.serverMessage;
        return e.status ? `伺服器錯誤（HTTP ${e.status}）` : '伺服器暫時連不上後端';
    }
    // action 呼叫本身丟錯 = 請求沒送到或沒拿到回應。原始訊息一併顯示，下次不必再從 server log 反推
    const detail = err instanceof Error && err.message ? `：${err.message}` : '';
    return `連線中斷，沒送到伺服器${detail}`;
}

export type UploadFailure = { index: number; file: File; message: string };

/** 一批上傳的結果：失敗的張數（含原因）與「壓縮失敗、改傳原檔」但成功的張數。 */
export type UploadReport = { failures: UploadFailure[]; uncompressed: number };

/** 一批結束後給畫面的兩行字：`error`（有失敗才有）與 `notice`（有張數改傳原檔才有）。 */
export function summarizeUpload(report: UploadReport, total: number): { error: string | null; notice: string | null } {
    const { failures, uncompressed } = report;
    let error: string | null = null;
    if (failures.length) {
        const shown = failures.slice(0, 3).map(f => `${f.file.name}（${f.message}）`).join('、');
        const more = failures.length > 3 ? ` 等 ${failures.length} 張` : '';
        error = `${failures.length}/${total} 張上傳失敗：${shown}${more}`;
    }
    const notice = uncompressed
        ? `${uncompressed} 張在瀏覽器壓縮失敗，已改傳原檔（檔案較大、較容易因網路不穩失敗）`
        : null;
    return { error, notice };
}
