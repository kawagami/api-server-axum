/**
 * 後端請求的路徑與 query 組裝（純函式，`libs/backend.ts` 用；可在 vitest 直接測）。
 *
 * 只收「以 `/` 開頭的路徑」而不是完整 URL：base（`API_URL`）由 `libs/backend.ts` 內部拼上，
 * 呼叫端從型別到執行期都沒辦法把請求送去後端以外的主機。
 */

/** 後端路徑：一律 `/` 開頭（`/blogs`、`/admin/users/3/roles`），不含 scheme / host */
export type ApiPath = `/${string}`;

export type QueryValue = string | number | boolean | null | undefined;
export type Query = Record<string, QueryValue>;

/**
 * 組路徑的 tagged template：插值一律 `encodeURIComponent`。
 *
 *     path`/blogs/${id}/comments`
 *
 * 參數多半來自 Server Action 的引數（client 送來、不可信）。沒 encode 的話 `id = "x?admin=1"`、
 * `"a/b"` 都會改變打到的端點；`.` / `..` 不會被 encodeURIComponent 處理、fetch 會把它正規化成
 * 上一層，所以直接拒絕。
 */
export function path(strings: TemplateStringsArray, ...values: (string | number)[]): ApiPath {
    let out = strings[0];
    values.forEach((value, i) => {
        const segment = String(value);
        if (segment === "." || segment === ".." || segment === "") {
            throw new Error(`path: 不合法的路徑參數 ${JSON.stringify(segment)}`);
        }
        out += encodeURIComponent(segment) + strings[i + 1];
    });
    return assertApiPath(out);
}

/** 執行期再擋一次：`//host`（protocol-relative）或含 scheme 的值不准當路徑 */
export function assertApiPath(p: string): ApiPath {
    if (!p.startsWith("/") || p.startsWith("//") || p.includes("://")) {
        throw new Error(`後端路徑必須是 / 開頭的相對路徑：${JSON.stringify(p)}`);
    }
    return p as ApiPath;
}

/**
 * 路徑 + query。`null` / `undefined` / 空字串視同沒給（各 api 函式原本的 `if (x) params.set(...)`）；
 * `0` 與 `false` 照送 —— 要「false 就不送」請在呼叫端傳 `x || undefined`。
 */
export function withQuery(p: ApiPath, query?: Query): string {
    if (!query) return p;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
        if (value === undefined || value === null || value === "") continue;
        params.set(key, String(value));
    }
    const qs = params.toString();
    return qs ? `${p}${p.includes("?") ? "&" : "?"}${qs}` : p;
}
