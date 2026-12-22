// 打自家後端的唯一入口（server 端）。三個 client 的差別只在認證與預設值：
//
//   publicApi  —— 不帶 token、10s 逾時、可吃 Next Data Cache（`next: { revalidate, tags }`）；
//                 非 GET 自動轉發訪客 IP（GET 不轉，否則快取按 IP 分裂，見 libs/client-ip.ts）
//   adminApi   —— 帶 `session` cookie 的 token、30s、no-store、轉發 IP；401 → /admin/login?redirect=
//   memberApi  —— 帶 `access_token` cookie 的 token、30s、no-store、轉發 IP；401 → /{locale}/login
//
// 每個 client 都有 get / post / put / patch / delete<T>()：**回應必須是 JSON**，2xx 卻沒有 body
// 或 parse 不了就丟 ApiError，不會回 null 冒充 T。後端回 204 的寫入用 send()（不讀 body）。
// 失敗一律丟 `libs/api-error.ts` 的 ApiError（帶 status / errorData）。
//
// ⚠️ 刻意**不是** "use server"：那會把 export 登記成 Server Action（有 action ID、server 會受理呼叫），
// 被 client 元件 import 一次就等於一個會自動帶上 session token 的代理。`server-only` 讓誤用直接 build 失敗。
// 路徑只收 `/` 開頭的 ApiPath（base 在這裡拼），變數一律用 path`` 標籤 encode —— 打不到後端以外的主機，
// 參數也改不了打到的端點。
import "server-only";

import { cookies, headers as nextHeaders } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { ADMIN_SESSION_COOKIE } from "@/libs/admin-session";
import { createApiError } from "@/libs/api-error";
import { assertApiPath, withQuery, type ApiPath, type Query } from "@/libs/backend-path";
import { clientIpHeaders } from "@/libs/client-ip";
import { MEMBER_ACCESS_COOKIE } from "@/libs/member-session";

export { path, type ApiPath } from "@/libs/backend-path";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface BackendFetchOptions {
    query?: Query;
    /** JSON body：自動 `JSON.stringify` 並帶 `Content-Type: application/json` */
    json?: unknown;
    /** 其他 body（例如上傳的 FormData）；與 `json` 擇一 */
    body?: BodyInit;
    headers?: Record<string, string>;
    /** 帶成 `Authorization: Bearer` */
    token?: string;
    /** 轉發訪客真實 IP 給後端限流（理由見 libs/client-ip.ts） */
    forwardIp?: boolean;
    cache?: RequestCache;
    next?: RequestInit["next"];
    timeoutMs?: number;
}

const PUBLIC_TIMEOUT_MS = 10_000;
/** 帶認證的請求與 OAuth exchange（後端要再打 provider 的 API，單支最長 30 秒）共用 */
export const AUTH_TIMEOUT_MS = 30_000;

/**
 * 原始 Response 版：給要自己讀狀態碼、寫 cookie 的認證 Route Handler（app/api/auth/**、OAuth callback）。
 * 一般資料存取用下面的 publicApi / adminApi / memberApi。
 */
export async function backendFetch(method: Method, p: ApiPath, opts: BackendFetchOptions = {}): Promise<Response> {
    const base = process.env.API_URL;
    if (!base) throw new Error("API_URL 未設定");
    const { query, json, body, token, forwardIp, cache, next, timeoutMs = PUBLIC_TIMEOUT_MS } = opts;
    return fetch(base + withQuery(assertApiPath(p), query), {
        method,
        headers: {
            ...(json !== undefined && { "Content-Type": "application/json" }),
            ...(token && { Authorization: `Bearer ${token}` }),
            ...(forwardIp && (await clientIpHeaders())),
            ...opts.headers,
        },
        body: json !== undefined ? JSON.stringify(json) : body,
        cache,
        next,
        signal: AbortSignal.timeout(timeoutMs),
    });
}

/** client 方法收的選項：token / IP / 逾時由 client 決定，呼叫端不碰 */
export type ApiCallOptions = Pick<BackendFetchOptions, "query" | "json" | "body" | "headers" | "cache" | "next">;

interface ClientConfig {
    /** 存 token 的 cookie；不給 = 不帶認證 */
    tokenCookie?: string;
    /** 401 時呼叫（丟 Next redirect）；不給 = 401 照一般錯誤丟出 */
    onUnauthorized?: () => Promise<never>;
    timeoutMs: number;
    /** 帶認證的回應因人而異，一律 no-store，不讓呼叫端開快取 */
    noStore: boolean;
    forwardIp: (method: Method) => boolean;
}

async function readJsonOrNull(res: Response): Promise<unknown> {
    try {
        const text = await res.text();
        return text ? JSON.parse(text) : null;
    } catch {
        // 錯誤 body 可能不是 JSON（nginx 的 502 頁、空 body）
        return null;
    }
}

function createClient(cfg: ClientConfig) {
    async function request(method: Method, p: ApiPath, opts: ApiCallOptions = {}): Promise<Response> {
        const token = cfg.tokenCookie ? (await cookies()).get(cfg.tokenCookie)?.value : undefined;
        const res = await backendFetch(method, p, {
            ...opts,
            token,
            forwardIp: cfg.forwardIp(method),
            cache: cfg.noStore ? "no-store" : opts.cache,
            timeoutMs: cfg.timeoutMs,
        });

        // 只有 401（沒登入 / token 失效）才導回登入頁。403 是「已登入但權限不足」
        // （權限放大防護、指派 super_admin…），導去登入頁只會讓人重新登入後又被擋，
        // 看不到原因 —— 照一般錯誤丟出，由呼叫端顯示。
        if (res.status === 401 && cfg.onUnauthorized) return cfg.onUnauthorized();
        if (!res.ok) {
            const errorData = (await readJsonOrNull(res)) as { message?: string; code?: string } | null;
            throw createApiError(`API ${res.status}: ${res.statusText}`, res.status, errorData);
        }
        return res;
    }

    async function json<T>(method: Method, p: ApiPath, opts?: ApiCallOptions): Promise<T> {
        const res = await request(method, p, opts);
        const text = await res.text();
        // 2xx 卻沒有可用的 body = 前後端契約沒對齊（該端點其實回 204？那要改用 send()）。
        // 不帶 status：這不是 HTTP 錯誤，呼叫端的 apiErrorStatus 分流不該把它當成 200 什麼的
        if (!text) throw createApiError(`${method} ${p}: 回應沒有 body`);
        try {
            return JSON.parse(text) as T;
        } catch {
            throw createApiError(`${method} ${p}: 回應不是 JSON`);
        }
    }

    return {
        get: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("GET", p, opts),
        post: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("POST", p, opts),
        put: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("PUT", p, opts),
        patch: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("PATCH", p, opts),
        delete: <T>(p: ApiPath, opts?: ApiCallOptions) => json<T>("DELETE", p, opts),
        /** 不讀回應 body：後端回 204 的寫入（刪除、改狀態…） */
        async send(method: Method, p: ApiPath, opts?: ApiCallOptions): Promise<void> {
            const res = await request(method, p, opts);
            await res.body?.cancel();
        },
    };
}

export const publicApi = createClient({
    timeoutMs: PUBLIC_TIMEOUT_MS,
    noStore: false,
    // 公開端受限流的都是寫入（留言、訪客訊息、工具）；GET 走 Data Cache，帶逐訪客 header 會讓快取分裂
    forwardIp: (method) => method !== "GET",
});

export const adminApi = createClient({
    tokenCookie: ADMIN_SESSION_COOKIE,
    onUnauthorized: async () => {
        const referer = (await nextHeaders()).get("referer") || "";
        let redirectPath = "/admin";
        try {
            if (referer) redirectPath = new URL(referer).pathname;
        } catch { /* ignore invalid referer */ }
        redirect(`/admin/login?redirect=${encodeURIComponent(redirectPath)}`);
    },
    timeoutMs: AUTH_TIMEOUT_MS,
    noStore: true,
    forwardIp: () => true,
});

export const memberApi = createClient({
    tokenCookie: MEMBER_ACCESS_COOKIE,
    onUnauthorized: async () => {
        redirect(`/${await getLocale()}/login`);
    },
    timeoutMs: AUTH_TIMEOUT_MS,
    noStore: true,
    forwardIp: () => true,
});
