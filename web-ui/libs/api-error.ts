import { rethrowInterrupt } from "@/runtime/interrupt";

/**
 * 後端錯誤回應在前端的形狀。
 *
 * `libs/backend.ts`（publicApi / adminApi / memberApi）失敗時都丟這個：
 * message 是 `API {status}: {statusText}`，另掛 `status`（number）與 `errorData`（parse 過的 body）。
 * 一律用 `createApiError` 建，不要各自 `Object.assign`。
 *
 * 存在的理由：型別沒匯出時，每個 catch 區塊都得自己 inline cast
 * `err as Error & { status?: number; ... }`，而漏掉的地方只好退化成比對訊息字串
 * （`msg.includes("429")`）—— 那種寫法在錯誤訊息改文案的當下就靜默失效。
 */
export interface ApiError extends Error {
    status?: number;
    errorData?: { message?: string; code?: string } | null;
}

/** 建一個 `ApiError`。`status` 省略 = 不是 HTTP 錯誤（例如 2xx 卻沒有 JSON body） */
export function createApiError(
    message: string,
    status?: number,
    errorData: ApiError["errorData"] = null,
): ApiError {
    return Object.assign(new Error(message), { status, errorData });
}

/** HTTP 狀態碼；不是 API 錯誤（網路中斷、逾時）回 undefined */
export function apiErrorStatus(e: unknown): number | undefined {
    const status = (e as ApiError | null)?.status;
    return typeof status === "number" ? status : undefined;
}

/** 後端給的錯誤訊息，沒有就用呼叫端的 fallback（不要把 `API 500: …` 這種原文露給使用者） */
export function apiErrorMessage(e: unknown, fallback: string): string {
    return (e as ApiError | null)?.errorData?.message || fallback;
}

/**
 * 寫入動作的失敗結果。放在**回傳值**裡而不是丟錯：型別會逼呼叫端處理失敗，
 * 丟錯的話漏接只會變成一顆按了沒反應的按鈕。
 */
export interface ActionFailure {
    ok: false;
    /** 網路中斷 / 逾時為 undefined */
    status?: number;
    message?: string;
}

export type ActionResult<T = void> = { ok: true; data: T } | ActionFailure;

/**
 * 把 catch 到的錯誤轉成 `ActionFailure`。
 * `redirect()` / `notFound()` 丟的 `Interrupt` 必須重丟，吞掉就不會轉址（401 不走這裡，由 libs/backend.ts 直接離開頁面）。
 */
export function toActionFailure(e: unknown): ActionFailure {
    rethrowInterrupt(e);
    return { ok: false, status: apiErrorStatus(e), message: (e as ApiError | null)?.errorData?.message };
}

/**
 * 寫入動作（`api/*.actions.ts`、頁面的 `actions.ts`）的標準包裝：`fn` 成功 → `{ ok: true, data }`，丟錯 → `toActionFailure`
 * （轉址照常重丟）。一律用它，不要自己寫 try/catch。
 */
export async function runAction<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
    try {
        return { ok: true, data: await fn() };
    } catch (e) {
        return toActionFailure(e);
    }
}

/**
 * 呼叫回 `ActionResult` 的函式：萬一它還是丟錯（沒用 `runAction` 包到的部分）也收成
 * `{ ok: false }`（status 為 undefined），呼叫端只要一個 `if (!res.ok)`，不必再包 try/catch。
 * 轉址照常重丟。
 *
 *     const res = await callAction(() => deleteBlog(id));
 *     if (!res.ok) return setError(res.message ?? DELETE_FAILED);
 */
export async function callAction<T>(fn: () => Promise<ActionResult<T>>): Promise<ActionResult<T>> {
    try {
        return await fn();
    } catch (e) {
        rethrowInterrupt(e);
        return { ok: false };
    }
}
