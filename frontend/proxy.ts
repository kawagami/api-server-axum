import { jwtVerify } from "jose";
import createMiddleware from 'next-intl/middleware';
import { NextRequest, NextResponse } from "next/server";
import { routing } from './i18n/routing';
import {
    MEMBER_ACCESS_COOKIE,
    MEMBER_REFRESH_COOKIE,
    setMemberSessionCookies,
    type MemberTokens,
} from './libs/member-session';
import { authorFromPath, blogIdFromPath, createAuthorChecker, createBlogExistenceChecker } from './libs/blog-existence';
import { safeRedirectPath } from './libs/safe-redirect';
import { isPathEnabled, requiredFeatures } from './libs/feature-routes';
import { resolveEnabledFeatures } from './libs/enabled-features';
import { changelogRepo } from './libs/changelog';

const intlMiddleware = createMiddleware(routing);

export const config = {
    // opengraph-image 沒有副檔名，不排除的話會被 intl middleware 加上 locale prefix 而 404
    matcher: ['/((?!_next|api|auth|opengraph-image|.*\\..*).*)'],
};

/** access_token 離過期不到這麼久就先續，免得 render 到一半過期 */
const REFRESH_LEEWAY_SEC = 60;

function jwtSecret(): Uint8Array {
    return new TextEncoder().encode(process.env.JWT_SECRET);
}

/** 登入頁導走前問後端確認 session 的逾時；逾時就照常顯示登入頁 */
const ADMIN_SESSION_CHECK_TIMEOUT_MS = 1500;

/**
 * 管理員 session 是否真的還有效（給「已登入打開 /admin/login」導走用）。
 * **不能只驗 JWT 簽章**：後端撤銷的 session（別處登出、改密碼、帳號被刪）JWT 仍有效，
 * 導去 /admin 後 adminApi 遇到 401 又導回 /admin/login → 兩頁無限互跳。
 * 所以簽章過了還要打一次 /admin/auth/me；後端錯誤 / 逾時一律當無效（顯示登入頁，最差就是多登一次）。
 * 只在打開登入頁時才打，不影響其他後台頁。
 */
async function hasLiveAdminSession(token: string): Promise<boolean> {
    try {
        const { payload } = await jwtVerify(token, jwtSecret());
        if (payload.role !== 'admin') return false;
        const res = await fetch(`${process.env.API_URL}/admin/auth/me`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store',
            signal: AbortSignal.timeout(ADMIN_SESSION_CHECK_TIMEOUT_MS),
        });
        return res.ok;
    } catch {
        return false;
    }
}

/** 簽章有效、是會員 token、且離過期超過 leeway */
async function isFreshMemberToken(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    try {
        const { payload } = await jwtVerify(token, jwtSecret());
        return payload.role === 'member'
            && typeof payload.exp === 'number'
            && payload.exp - Date.now() / 1000 > REFRESH_LEEWAY_SEC;
    } catch {
        return false;
    }
}

/**
 * 有效的會員 access_token（給「已登入打開 /login」導走用）。條件與後端 `authorize_member` 一致：
 * 簽章 + 未過期 + role=member + 數字 sub，**後端不查 DB** —— 所以這裡判定有效的，後端也不會回 401，
 * 不會發生後台那種「導走 → 401 → 導回登入頁」的無限互跳（後台 session 可被撤銷，見 hasLiveAdminSession）
 */
async function isMemberToken(token: string | undefined): Promise<boolean> {
    if (!token) return false;
    try {
        const { payload } = await jwtVerify(token, jwtSecret());
        return payload.role === 'member' && typeof payload.sub === 'string' && /^\d+$/.test(payload.sub);
    } catch {
        return false;
    }
}

/**
 * access_token 沒了（cookie 與 JWT 同為 1 小時）或快過期、且手上有 refresh_token 時，
 * 向後端 `POST /oauth/refresh` 換一組新的。拿不到就回 null，這次請求照「未登入」處理。
 *
 * - 失敗時**不刪** refresh_token cookie：後端每次續期都會輪換 jti，兩個請求同時拿同一張
 *   refresh token 來換時，後到的那個必然失敗；這時刪 cookie 會把先到那個剛寫下的新 token
 *   一起蓋掉。真正失效的 refresh token 由它自己的 30 天效期或下次登入覆寫收掉。
 * - refresh token 本身已過期 / 簽章不對就不打後端，省一趟必敗的請求。
 * - router prefetch 不續期：頁面載入時會一次平行發多個 prefetch，全都帶同一張 refresh
 *   token 去換，只有一個會成功，其餘反而撞上上面那種輪換競態。
 */
async function refreshMemberTokens(req: NextRequest): Promise<MemberTokens | null> {
    if (req.headers.has('next-router-prefetch')) return null;

    const refreshToken = req.cookies.get(MEMBER_REFRESH_COOKIE)?.value;
    if (!refreshToken) return null;
    if (await isFreshMemberToken(req.cookies.get(MEMBER_ACCESS_COOKIE)?.value)) return null;

    try {
        await jwtVerify(refreshToken, jwtSecret());
    } catch {
        return null;
    }

    try {
        // 同 libs/client-ip.ts：轉發訪客真實 IP，否則後端限流把所有人算成 frontend 容器
        const ip = req.headers.get('CF-Connecting-IP');
        const res = await fetch(`${process.env.API_URL}/oauth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(ip ? { 'CF-Connecting-IP': ip } : {}) },
            body: JSON.stringify({ refresh_token: refreshToken }),
            cache: 'no-store',
            signal: AbortSignal.timeout(5_000),
        });
        if (!res.ok) return null;
        const tokens = (await res.json()) as Partial<MemberTokens>;
        return tokens.access_token && tokens.refresh_token
            ? { access_token: tokens.access_token, refresh_token: tokens.refresh_token }
            : null;
    } catch {
        return null;
    }
}

/** 文章不存在就回真正的 404（理由與快取策略見 libs/blog-existence.ts） */
const blogMayExist = createBlogExistenceChecker({
    head: async (id) => {
        const res = await fetch(`${process.env.API_URL}/blogs/${id}`, {
            method: 'HEAD',
            cache: 'no-store',
            signal: AbortSignal.timeout(1_500),
        });
        return res.status;
    },
});

/** 作者頁：作者一篇文章都沒有就回真的 404（理由見 libs/blog-existence.ts 的作者頁一節） */
const authorMayExist = createAuthorChecker({
    count: async (author) => {
        const qs = new URLSearchParams({ author, page: '1', per_page: '1' });
        const res = await fetch(`${process.env.API_URL}/blogs?${qs}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(1_500),
        });
        if (!res.ok) throw new Error(`blogs ${res.status}`);
        const { total } = (await res.json()) as { total?: unknown };
        if (typeof total !== 'number') throw new Error('blogs: no total');
        return total;
    },
});

/** 功能開關快取：每個請求都打 /settings/public 太浪費。後台改開關後最多 FEATURES_TTL_MS 才生效（頁面本身的 fetch cache 是 60 秒） */
const FEATURES_TTL_MS = 30_000;
/** 後端掛掉時也記一下（fail-open 結果），免得每個請求都卡 1.5 秒逾時 */
const FEATURES_FAIL_TTL_MS = 10_000;
let featuresCache: { at: number; ttl: number; enabled: Promise<string[] | null> } | null = null;

/** instance 開著的功能（null = 全開）。取不到一律當全開：這層只是讓狀態碼正確，不能因為後端抖一下就把整站變 404 */
function enabledFeatures(): Promise<string[] | null> {
    const now = Date.now();
    if (featuresCache && now - featuresCache.at < featuresCache.ttl) return featuresCache.enabled;
    // 存 Promise：快取過期那一刻同時進來的請求共用同一次查詢
    const entry = {
        at: now,
        ttl: FEATURES_TTL_MS,
        enabled: fetch(`${process.env.API_URL}/settings/public`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(1_500),
        })
            .then(async res => {
                if (!res.ok) throw new Error(`settings ${res.status}`);
                return resolveEnabledFeatures(((await res.json()) as { enabled_features?: unknown }).enabled_features);
            })
            .catch(() => {
                entry.ttl = FEATURES_FAIL_TTL_MS;
                return null;
            }),
    };
    featuresCache = entry;
    return entry.enabled;
}

/**
 * 這個前台路徑在本 instance 是否存在（功能開關、`/changelog` 的 GITHUB_REPO）。
 * `rest` 是去掉語系前綴的路徑
 */
async function pageExists(rest: string): Promise<boolean> {
    if (rest === '/changelog' && !changelogRepo()) return false;
    if (!requiredFeatures(rest)) return true; // 不受開關控制的頁不必查設定
    return isPathEnabled(rest, await enabledFeatures());
}

/**
 * 沒有任何路由對應的路徑：走 `app/not-found.tsx`，是**真的** HTTP 404。
 * 不能指向 `(public)` 底下的頁面再 notFound()：那邊被 `(public)/loading.tsx` 包著，
 * 就算同步丟也已經開始串流，只會拿到 200 + noindex（production build 實測過）
 */
const MISSING_PATH = '__missing';

const OVERRIDE_HEADERS = 'x-middleware-override-headers';
const REQUEST_HEADER_PREFIX = 'x-middleware-request-';

/**
 * 讓**這一次**請求的 Server Component / Server Action 就讀到新 token。
 *
 * `cookies()` 讀的是 request header；只寫 Set-Cookie 的話要等瀏覽器下一個請求才生效，
 * 這次 render 會以未登入身分跑（會員頁被 memberApi 的 401 導去登入頁）。
 * 官方做法是 `NextResponse.next({ request: { headers } })`，但 response 由 intl middleware
 * 產生，所以把那組覆寫 header 算出來併進去 —— 與 intl 自己設的覆寫取聯集，不蓋掉它的。
 *
 * 兩個 header 名稱是 Next 內部實作（非公開 API）。2026-12-15 E2E 實驗：拿掉這段續期照樣成功 ——
 * next-intl 4.17 的 middleware 已用官方 API 把整份 request header（含上面 req.cookies.set 改過的 cookie）
 * 往下帶，這裡目前只是保險。行為由 e2e/auth.e2e.ts 守（升 Next / next-intl 後跑 `pnpm e2e --grep refresh_token`），
 * 真正不能動的是 req.cookies.set 要在 intlMiddleware(req) 之前。
 */
function forwardRequestCookies(res: NextResponse, req: NextRequest): void {
    const carrier = NextResponse.next({ request: { headers: req.headers } });
    const keys = new Set(
        [res.headers.get(OVERRIDE_HEADERS), carrier.headers.get(OVERRIDE_HEADERS)]
            .flatMap(v => v?.split(',') ?? [])
            .filter(Boolean),
    );
    carrier.headers.forEach((value, key) => {
        if (key.startsWith(REQUEST_HEADER_PREFIX) && !res.headers.has(key)) res.headers.set(key, value);
    });
    keys.add('cookie');
    res.headers.set(`${REQUEST_HEADER_PREFIX}cookie`, req.headers.get('cookie') ?? '');
    res.headers.set(OVERRIDE_HEADERS, [...keys].join(','));
}

/** rewrite 到沒有任何路由的路徑 → `app/not-found.tsx`，真的 HTTP 404（網址列不變） */
function rewriteToMissing(req: NextRequest, locale: string, tokens: MemberTokens | null): NextResponse {
    const url = req.nextUrl.clone();
    url.pathname = `/${locale}/${MISSING_PATH}`;
    // 這條沒經過 intl middleware，要自己帶語系，否則 app/not-found.tsx 會落回預設語系（英日文頁出中文）
    const headers = new Headers(req.headers);
    headers.set('X-NEXT-INTL-LOCALE', locale);
    const missing = NextResponse.rewrite(url, { request: { headers } });
    if (tokens) setMemberSessionCookies(missing.cookies, tokens);
    return missing;
}

export default async function proxy(req: NextRequest) {
    const path = req.nextUrl.pathname;

    // Admin routes — auth check, skip intl
    if (path.startsWith('/admin')) {
        if (path.startsWith('/admin/login')) {
            // 已登入還打開登入頁（書籤、上一頁）→ 直接送回去，不再顯示登入表單
            const value = req.cookies.get('session')?.value;
            if (value && await hasLiveAdminSession(value)) {
                const target = safeRedirectPath(req.nextUrl.searchParams.get('redirect'), '/admin');
                // ?redirect=/admin/login 會導回自己 → 無限轉址
                const dest = target.startsWith('/admin/login') ? '/admin' : target;
                return NextResponse.redirect(new URL(dest, req.url));
            }
        } else {
            const value = req.cookies.get('session')?.value;
            const loginUrl = new URL('/admin/login', req.url);
            loginUrl.searchParams.set('redirect', path + req.nextUrl.search);

            if (!value) return NextResponse.redirect(loginUrl);

            try {
                const { payload } = await jwtVerify(value, jwtSecret());
                // 也要驗 role：admin 與 member 的 token 用同一把 secret 簽，
                // 只驗簽章的話把 member 的 access_token 塞進 session cookie 就能進
                // /admin/* 的頁面外殼。後端 authorize_and_load 會擋成 401（無資料外洩），
                // 但前端不該比後端寬鬆。
                if (payload.role !== 'admin') return NextResponse.redirect(loginUrl);
            } catch {
                return NextResponse.redirect(loginUrl);
            }
        }
        return NextResponse.next();
    }

    // 會員 token 續期：必須在下面的會員頁檢查之前，否則過期的人會先被導去登入頁
    const tokens = await refreshMemberTokens(req);
    if (tokens) {
        req.cookies.set(MEMBER_ACCESS_COOKIE, tokens.access_token);
        req.cookies.set(MEMBER_REFRESH_COOKIE, tokens.refresh_token);
    }

    const pathLocale = routing.locales.find(l => path === `/${l}` || path.startsWith(`/${l}/`));

    // 已登入還打開會員登入頁（書籤、上一頁、別頁的登入連結）→ 直接送去目的地，不再顯示 Google 登入鈕。
    // 放在續期之後：快過期的人這次已換到新 token，一樣算已登入
    const loginLocale = routing.locales.find(l => path === `/${l}/login`);
    if (loginLocale && await isMemberToken(req.cookies.get(MEMBER_ACCESS_COOKIE)?.value)) {
        const fallback = `/${loginLocale}/dashboard`;
        const target = safeRedirectPath(req.nextUrl.searchParams.get('redirect'), fallback);
        // ?redirect= 指回登入頁本身會無限轉址
        const targetPath = target.split(/[?#]/)[0];
        const dest = targetPath === '/login' || routing.locales.some(l => targetPath === `/${l}/login`) ? fallback : target;
        const res = NextResponse.redirect(new URL(dest, req.url));
        if (tokens) setMemberSessionCookies(res.cookies, tokens);
        return res;
    }

    // 本 instance 關掉的功能（與 GITHUB_REPO 沒設的 /changelog）：回真的 404。
    // 要在會員頁檢查之前 —— 否則關掉的會員功能（投資組合、飲食紀錄）會先把訪客導去登入頁
    if (pathLocale) {
        const rest = path.slice(pathLocale.length + 1) || '/';
        if (!(await pageExists(rest))) return rewriteToMissing(req, pathLocale, tokens);
    }

    // Member-only routes — check access_token
    // 功能的 settings 子頁由所屬 prefix 涵蓋，不另列
    const memberPaths = ['/dashboard', '/profile', '/portfolio', '/food-log'];
    const isMemberRoute = routing.locales.some(locale =>
        memberPaths.some(p => path === `/${locale}${p}` || path.startsWith(`/${locale}${p}/`))
    );

    if (isMemberRoute) {
        const accessToken = req.cookies.get(MEMBER_ACCESS_COOKIE)?.value;
        if (!accessToken) {
            const locale = routing.locales.find(l => path.startsWith(`/${l}/`) || path === `/${l}`) ?? routing.defaultLocale;
            const loginUrl = new URL(`/${locale}/login`, req.url);
            loginUrl.searchParams.set('redirect', path + req.nextUrl.search);
            return NextResponse.redirect(loginUrl);
        }
    }

    // 不存在的文章：rewrite 到沒有對應頁面的路徑拿真正的 404（網址列不變）。
    // router prefetch 不查：列表頁一次 prefetch 十篇，全部打後端不划算，真的點進去時才查
    const blogId = req.headers.has('next-router-prefetch') ? null : blogIdFromPath(path, routing.locales);
    if (blogId !== null && !(await blogMayExist(blogId))) {
        return rewriteToMissing(req, path.split('/')[1], tokens);
    }
    const author = req.headers.has('next-router-prefetch') ? null : authorFromPath(path, routing.locales);
    if (author !== null && !(await authorMayExist(author))) {
        return rewriteToMissing(req, path.split('/')[1], tokens);
    }

    // Apply intl routing for all public routes
    const res = intlMiddleware(req);
    if (tokens) {
        setMemberSessionCookies(res.cookies, tokens);
        // intl 回 redirect（例如補 locale 前綴）時，瀏覽器跟過去自然帶新 cookie，不必轉發
        if (!res.headers.has('location')) forwardRequestCookies(res, req);
    }
    return res;
}
