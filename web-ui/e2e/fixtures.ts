import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { test as base, expect, type BrowserContext, type Page, type Request } from "@playwright/test";

export { expect };

// ── 環境（全部由 e2e/run.sh 設定） ──────────────────────────────────────────
function env(name: string): string {
    const v = process.env[name];
    if (!v) throw new Error(`${name} 未設定：E2E 要用 e2e/run.sh 跑（pnpm e2e）`);
    return v;
}

// ── 種子資料（對應 e2e/seed.sql） ────────────────────────────────────────────
export const PASSWORD = "Test-pass-1234";
/** 存檔、留言用 */
export const BLOG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
/** 刪除用 */
export const BLOG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export type AdminName = "tester" | "editor";

// ── 直接看 / 改資料庫與 Redis（斷言寫進 DB 了沒、暫時拔權限） ───────────────
export function sql(query: string): string {
    return execFileSync("docker", ["exec", env("E2E_PG"), "psql", "-q", "-U", "kawa", "-d", "kawa", "-tAc", query], {
        encoding: "utf8",
    }).trim();
}

export function redis(...args: string[]): string {
    return execFileSync("docker", ["exec", env("E2E_REDIS"), "redis-cli", ...args], { encoding: "utf8" }).trim();
}

export const count = (table: string) => Number(sql(`select count(*) from ${table}`));
export const adminId = (name: AdminName) => sql(`select id from users where name = '${name}'`);

/**
 * 後端把管理員的身分與權限快取在 Redis `user:identity:{id}`；直接改 DB 的權限之後要清掉，
 * 不然下一個請求還是吃舊權限。
 */
function dropIdentityCache() {
    delKeys("user:identity:*");
}

function delKeys(pattern: string) {
    redis("eval", "for _, k in ipairs(redis.call('keys', ARGV[1])) do redis.call('del', k) end", "0", pattern);
}

const adminGrant = (resource: string, action: string) => `role_id = (select id from roles where name = 'admin')
    and permission_id = (select id from permissions where resource = '${resource}' and action = '${action}')`;

function grantAdmin(resource: string, action: string) {
    sql(`insert into role_permissions (role_id, permission_id)
         select (select id from roles where name = 'admin'),
                (select id from permissions where resource = '${resource}' and action = '${action}')`);
}

function revokeAdmin(resource: string, action: string): boolean {
    return sql(`delete from role_permissions where ${adminGrant(resource, action)} returning 1`) === "1";
}

/** 暫時拔掉 admin 角色的某個權限（editor 是 admin），跑完 fn 一定補回去 */
export async function withoutAdminPermission(resource: string, action: string, fn: () => Promise<void>) {
    if (!revokeAdmin(resource, action)) {
        throw new Error(`admin 角色本來就沒有 ${resource}:${action}，測試前提不成立`);
    }
    dropIdentityCache();
    try {
        await fn();
    } finally {
        grantAdmin(resource, action);
        dropIdentityCache();
    }
}

/** 暫時給 admin 角色加權限（`resource:action` 字串），跑完 fn 一定拔掉 */
export async function withAdminPermissions(permissions: string[], fn: () => Promise<void>) {
    const pairs = permissions.map((p) => p.split(":") as [string, string]);
    for (const [resource, action] of pairs) {
        if (sql(`select count(*) from role_permissions where ${adminGrant(resource, action)}`) !== "0") {
            throw new Error(`admin 角色本來就有 ${resource}:${action}，測試前提不成立`);
        }
        grantAdmin(resource, action);
    }
    dropIdentityCache();
    try {
        await fn();
    } finally {
        for (const [resource, action] of pairs) revokeAdmin(resource, action);
        dropIdentityCache();
    }
}

// ── 登入 ────────────────────────────────────────────────────────────────────
/**
 * 後台每次整頁載入都會馬上續期一次（libs/token-refresh.ts）。要撤銷 session 或撥時鐘的測試先等它完成，
 * 不然晚到的續期會把剛撤銷的 session 寫回去
 */
export const waitTokenRefresh = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/api/auth/refresh"));

/** 走真的登入頁（順便測到登入流程）；密碼登入後的 passkey 升級提示一律略過 */
export async function loginAdmin(page: Page, name: AdminName) {
    await page.goto("/admin/login");
    await submitAdminLogin(page, name);
}

/** 在已經開著的登入頁填表送出（測 `?redirect=` 時用），等到離開登入頁為止 */
export async function submitAdminLogin(page: Page, name: AdminName) {
    // 後端登入限流每 IP 每分鐘 5 次（middleware/rate_limit.rs），測試會連續登入好幾次
    delKeys("rate_limit:auth:*");
    await page.fill("#name", name);
    await page.fill("#password", PASSWORD);
    await page.click('button[type="submit"]');
    const leftLogin = (u: URL) => !u.pathname.startsWith("/admin/login");
    const skip = page.getByText("略過（30 天內不再詢問）");
    await Promise.race([skip.waitFor().then(() => skip.click()), page.waitForURL(leftLogin)]);
    await page.waitForURL(leftLogin);
}

/**
 * 清掉 web-server 的部落格快取（標籤、列表 60 秒，文章 5 分鐘）。直接寫資料庫或後端之後要呼叫，
 * 不然前台可能還是舊的，結果會隨著跑哪幾支測試而變。經過前端的寫入會自己清（`web-server/src/admin.rs` 的 `proxy`），
 * 被後端拒絕的也算，所以送一個假登入的寫入就好，不會改到資料
 */
export async function clearBlogCache() {
    const base = env("E2E_BASE_URL");
    const res = await fetch(`${base}/api/backend/admin/blogs/clear-cache`, { method: "DELETE", headers: { Origin: base, Cookie: "session=invalid" } });
    expect(res.status, "要送到後端才會清快取").toBe(401);
}

/** 清掉某類限流計數（`rate_limit:<scope>:<ip>`，scope 見後端 middleware/rate_limit.rs） */
export function resetRateLimit(scope: string) {
    delKeys(`rate_limit:${scope}:*`);
}

/** 用測試後端的密鑰自簽 */
function signJwt(claims: Record<string, string>, ttlSeconds: number): string {
    const iat = Math.floor(Date.now() / 1000);
    const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ ...claims, iat, exp: iat + ttlSeconds })}`;
    return `${body}.${createHmac("sha256", env("E2E_JWT_SECRET")).update(body).digest("base64url")}`;
}

/** 會員是 OAuth 登入，測試直接用 JWT_SECRET 自簽 access_token（後端驗的是同一把） */
export async function loginMember(context: BrowserContext) {
    const memberId = sql("select id from members where name = '會員甲'");
    const token = signJwt({ role: "member", sub: memberId }, 3600);
    await context.addCookies([{ name: "access_token", value: token, url: env("E2E_BASE_URL") }]);
}

/**
 * 只給 refresh_token、不給 access_token：模擬 access_token 過期（cookie 跟 JWT 同為 1 小時）的會員。
 * 後端驗 refresh token 是「簽章 + Redis 有 `member:refresh:{id}:{jti}`」（services/oauth.rs），
 * 所以自簽一張並把 jti 寫進 Redis，就等於後端剛發過這組。回傳寫進去的 jti，用來確認續期有輪換。
 */
export async function giveMemberRefreshTokenOnly(context: BrowserContext): Promise<string> {
    const memberId = sql("select id from members where name = '會員甲'");
    const jti = crypto.randomUUID();
    redis("set", `member:refresh:${memberId}:${jti}`, "1", "EX", "3600");
    const token = signJwt({ sub: memberId, jti }, 30 * 24 * 3600);
    await context.addCookies([{ name: "refresh_token", value: token, url: env("E2E_BASE_URL") }]);
    return jti;
}

/** 會員甲目前在 Redis 裡的 refresh token（jti → 剩餘秒數） */
export function memberRefreshTtls(): Map<string, number> {
    const prefix = `member:refresh:${sql("select id from members where name = '會員甲'")}:`;
    const keys = redis("--scan", "--pattern", `${prefix}*`).split("\n").filter(Boolean);
    return new Map(keys.map((k) => [k.slice(prefix.length), Number(redis("ttl", k))]));
}

/** 讓測試能切斷這個 context 之後開的頁面的 WebSocket。頁面設 `window.cut = true` 時連不回來 */
export const trackSockets = (context: BrowserContext) => context.addInitScript(() => {
    const w = window as unknown as { sockets: WebSocket[]; cut?: boolean };
    w.sockets = [];
    const Native = WebSocket;
    window.WebSocket = class extends Native {
        constructor(url: string | URL) { super(w.cut ? "ws://127.0.0.1:9" : url); w.sockets.push(this); }
    };
});

/** 模擬手機鎖屏、換網路：把這一頁的 WebSocket 全部關掉 */
export const dropSockets = (page: Page) =>
    page.evaluate(() => (window as unknown as { sockets: WebSocket[] }).sockets.forEach((s) => s.close()));

/** 1×1 透明 PNG */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

/** 後台／會員頁的操作與讀取，都由 web-server 轉給後端 */
export function isAction(req: Request): boolean {
    const { pathname } = new URL(req.url());
    return pathname.startsWith("/api/backend/") || pathname === "/api/auth/logout";
}

/**
 * 換到某頁（或重抓目前這頁）的請求。換頁抓的是那頁的程式與資料，看不出是哪一頁，
 * 所以要在前一頁載完之後才開始扣；後台首頁例外：站內換頁一定會先問「我是誰」，登入後則是整頁載入
 */
export function isPageLoad(req: Request, target: string): boolean {
    const { pathname } = new URL(req.url());
    if (req.method() !== "GET") return false;
    if (target === "/admin") return pathname === target || pathname === "/api/backend/admin/auth/me";
    return pathname === target || pathname.startsWith("/api/backend/") || /^\/assets\/.*\.js$/.test(pathname);
}

/**
 * 記下畫面上「進行中」的按鈕，`last()` 是離開前最後看到的（格式 `type:文字`）。
 * 整頁載入的請求被扣住時，Playwright 對頁面的操作（含 waitForTimeout）全部會停住，
 * 所以由頁面自己寫進 sessionStorage，放行到新頁之後再讀
 */
export async function recordBusy(page: Page) {
    await page.evaluate(() => {
        const save = () => sessionStorage.setItem("e2e-busy", JSON.stringify(
            [...document.querySelectorAll<HTMLButtonElement>('button[aria-busy="true"]')].map((b) => `${b.type}:${b.textContent?.trim()}`),
        ));
        save();
        setInterval(save, 30);
    });
    return { last: () => page.evaluate((): string[] => JSON.parse(sessionStorage.getItem("e2e-busy") ?? "[]")) };
}

/** 等 React 把「太早恢復」畫出來的時間。不能用 `page.waitForTimeout`，理由同 `recordBusy` */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

/** 把符合條件的請求扣住不放（檢查等待期間的畫面用）：`reached` 在第一個請求到達時完成，`release()` 全部放行 */
export async function holdRequests(page: Page, match: (req: Request) => boolean) {
    let release!: () => void;
    let arrive!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (arrive = resolve));
    await page.route("**/*", async (route) => {
        if (match(route.request())) {
            arrive();
            await gate;
        }
        return route.fallback();
    });
    return { reached, release };
}

// ── fixtures ────────────────────────────────────────────────────────────────
type Fixtures = {
    /** `actions.drop()` 之後所有操作請求（`isAction`）都會被攔掉（模擬沒送達），`actions.restore()` 恢復 */
    actions: { drop(): void; restore(): void };
};

export const test = base.extend<Fixtures>({
    // 每個測試結束時檢查頁面沒有未捕捉例外（client 端 throw、React 接手失敗都會落在這）
    page: async ({ page }, provide) => {
        // 圖片一律回 1×1：seed 的圖片網址不存在，不要真的打到正式站的圖片網域
        await page.route(/\/image\/\d+\/|\/\/media\.kawa\.homes\//, (route) =>
            route.fulfill({ contentType: "image/png", body: PIXEL }));
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await provide(page);
        expect(errors, "頁面不該有未捕捉例外").toEqual([]);
    },
    actions: async ({ page }, provide) => {
        let dropping = false;
        await page.route("**/*", (route) => {
            if (dropping && isAction(route.request())) {
                return route.abort("internetdisconnected");
            }
            return route.fallback();
        });
        await provide({
            drop: () => void (dropping = true),
            restore: () => void (dropping = false),
        });
    },
});
