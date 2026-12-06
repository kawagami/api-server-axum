/**
 * proxy 用：在頁面 render 前判斷 `/{locale}/blogs/{id}` 的文章存不存在，不存在就回真正的 HTTP 404。
 *
 * 為什麼要在 proxy 做：`(public)/loading.tsx` 讓整個前台一開始就以 200 串流，頁面裡的 `notFound()`
 * 只能補 `<meta name="robots" content="noindex">`、改不了狀態碼（Next 文件 streaming.md「Status codes」）。
 *
 * 成本控制：
 * - id 不是 UUID → 直接判定不存在，不打後端（後端對非 UUID 回 400）
 * - 確認存在的 id 記在記憶體 TTL 內不再問（文章頁本身走 Data Cache，不想因為這裡每次瀏覽都多打一次 DB）；
 *   代價是文章刪除後最多 TTL 這麼久仍是 200 + noindex，和改前一樣
 * - 後端錯誤、逾時、限流一律放行（交回頁面自己的 notFound()），這層只是讓狀態碼更正確，不能擋住正常文章
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 文章 id 一律是 UUID；後端對非 UUID 回 400（不是 404），呼叫前先擋掉 */
export function isBlogId(id: string): boolean {
    return UUID_RE.test(id);
}

export const BLOG_EXISTS_TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 1000;

/** `/{locale}/blogs/{id}` 才回 id；列表、作者頁（`/blogs/author/x`）、更深的路徑都回 null */
export function blogIdFromPath(path: string, locales: readonly string[]): string | null {
    const m = /^\/([^/]+)\/blogs\/([^/]+)\/?$/.exec(path);
    if (!m || !locales.includes(m[1]) || m[2] === "author") return null;
    try {
        return decodeURIComponent(m[2]);
    } catch {
        return m[2];
    }
}

export interface BlogExistenceDeps {
    /** 回後端 HEAD /blogs/{id} 的狀態碼；拋例外 = 網路錯誤 / 逾時 */
    head: (id: string) => Promise<number>;
    now?: () => number;
}

export function createBlogExistenceChecker({ head, now = Date.now }: BlogExistenceDeps) {
    const known = new Map<string, number>();

    /** false = 確定不存在（該回 404）；true = 存在或不確定（照常 render） */
    return async function blogMayExist(id: string): Promise<boolean> {
        if (!isBlogId(id)) return false;
        const key = id.toLowerCase();
        const until = known.get(key);
        if (until !== undefined && until > now()) return true;

        let status: number;
        try {
            status = await head(key);
        } catch {
            return true;
        }
        if (status === 404 || status === 400) {
            known.delete(key);
            return false;
        }
        if (status >= 200 && status < 300) {
            if (known.size >= MAX_ENTRIES) known.clear();
            known.set(key, now() + BLOG_EXISTS_TTL_MS);
        }
        return true;
    };
}

// ===== 作者頁 =====
// `/{locale}/blogs/author/{name}` 的作者一篇文章都沒有（打錯名字、改名、帳號刪了）時回真 404 ——
// 以前是 200 + 空列表，搜尋引擎照樣收錄一堆空頁。判斷方式：`GET /blogs?author=&per_page=1` 的 total。
// 成本與容錯規則同文章：有文章的作者記 TTL、後端錯誤 / 逾時一律放行

/** `/{locale}/blogs/author/{name}` 才回（解碼後的）作者名，其餘回 null */
export function authorFromPath(path: string, locales: readonly string[]): string | null {
    const m = /^\/([^/]+)\/blogs\/author\/([^/]+)\/?$/.exec(path);
    if (!m || !locales.includes(m[1])) return null;
    try {
        return decodeURIComponent(m[2]);
    } catch {
        return m[2];
    }
}

export interface AuthorCheckerDeps {
    /** 回該作者的文章總數；拋例外 = 網路錯誤 / 逾時 / 非 2xx */
    count: (author: string) => Promise<number>;
    now?: () => number;
}

export function createAuthorChecker({ count, now = Date.now }: AuthorCheckerDeps) {
    const known = new Map<string, number>();

    /** false = 確定沒有文章（該回 404）；true = 有文章或不確定 */
    return async function authorMayExist(author: string): Promise<boolean> {
        const until = known.get(author);
        if (until !== undefined && until > now()) return true;
        let total: number;
        try {
            total = await count(author);
        } catch {
            return true;
        }
        if (total > 0) {
            if (known.size >= MAX_ENTRIES) known.clear();
            known.set(author, now() + BLOG_EXISTS_TTL_MS);
            return true;
        }
        known.delete(author);
        return false;
    };
}
