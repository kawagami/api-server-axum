// `frontend/libs/backend.ts` 的瀏覽器版：打同源的 /api/backend，由 Rust 伺服器補上 token 再轉給 backend。
// 介面相同，所以 frontend/api/*.ts 與 *.actions.ts 原封不動就能用。
import { createApiError } from "@/libs/api-error";
import { assertApiPath, withQuery, type ApiPath, type Query } from "@/libs/backend-path";
import { boot } from "../boot";
import { getLocale } from "./intl";
import { leavePage } from "./navigation";

export { path, type ApiPath } from "@/libs/backend-path";
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export interface ApiCallOptions {
    query?: Query;
    json?: unknown;
    body?: BodyInit;
    headers?: Record<string, string>;
    cache?: RequestCache;
    /** Next.js 的快取設定，這裡用不到 */
    next?: unknown;
}

/** 比伺服器端轉送的 30 秒長一點，讓它先回明確的錯誤 */
const TIMEOUT_MS = 35_000;

/** 外框與頁面會同時要同一份資料（目前登入者），同時進行中的相同 GET 合併成一個 */
const inflight = new Map<string, Promise<string>>();

async function toLogin(p: ApiPath): Promise<never> {
    const login = p.startsWith("/admin/") ? "/admin/login" : `/${await getLocale()}/login`;
    return leavePage(`${login}?redirect=${encodeURIComponent(location.pathname + location.search)}`);
}

async function request(method: Method, p: ApiPath, opts: ApiCallOptions = {}): Promise<string> {
    if (import.meta.env.SSR) throw new Error("預先產生 HTML 時沒有資料");
    const { query, json, body } = opts;
    const res = await fetch(`/api/backend${withQuery(assertApiPath(p), query)}`, {
        method,
        // 呼叫端給的標頭只有登入 token（留言），那由伺服器補，不能從這裡送
        headers: json !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: json !== undefined ? JSON.stringify(json) : body,
        cache: "no-store",
        // 上傳不設：慢網路傳大圖本來就久，由 libs/upload-limits.ts 的整體逾時管
        signal: body ? undefined : AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401) return toLogin(p);
    const text = await res.text();
    if (!res.ok) {
        let errorData = null;
        try { errorData = JSON.parse(text); } catch { /* 錯誤內容不一定是 JSON */ }
        throw createApiError(`API ${res.status}: ${res.statusText}`, res.status, errorData);
    }
    return text;
}

function send(method: Method, p: ApiPath, opts?: ApiCallOptions): Promise<string> {
    if (method !== "GET") {
        inflight.clear(); // 寫入之後要的資料不能搭寫入之前的便車
        return request(method, p, opts);
    }
    const key = withQuery(p, opts?.query);
    let pending = inflight.get(key);
    if (!pending) {
        const started = request(method, p, opts).finally(() => { if (inflight.get(key) === started) inflight.delete(key); });
        inflight.set(key, pending = started);
    }
    return pending;
}

async function json<T>(method: Method, p: ApiPath, opts?: ApiCallOptions): Promise<T> {
    // 伺服器已經隨頁面帶下來的直接用；目前登入者在換頁或重抓時會丟掉（navigation.tsx）
    if (p === "/admin/auth/me" && boot.me) return boot.me as T;
    if (p === "/settings/public" && boot.settings) return boot.settings as T;
    const text = await send(method, p, opts);
    if (p === "/settings/public" && text) boot.settings = JSON.parse(text);
    if (!text) throw createApiError(`${method} ${p}: 回應沒有 body`);
    try {
        return JSON.parse(text) as T;
    } catch {
        throw createApiError(`${method} ${p}: 回應不是 JSON`);
    }
}

const client = {
    get: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("GET", p, opts),
    post: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("POST", p, opts),
    put: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("PUT", p, opts),
    patch: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("PATCH", p, opts),
    delete: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("DELETE", p, opts),
    async send(method: Method, p: ApiPath, opts?: ApiCallOptions): Promise<void> {
        await send(method, p, opts);
    },
};

// 帶哪個身分由伺服器依路徑決定，這裡三個都一樣
export const publicApi = client;
export const adminApi = client;
export const memberApi = client;
