import { execFileSync } from "node:child_process";
import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { SignJWT } from "jose";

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

/** 暫時拔掉 admin 角色的某個權限（editor 是 admin），跑完 fn 一定補回去 */
export async function withoutAdminPermission(resource: string, action: string, fn: () => Promise<void>) {
    const where = `role_id = (select id from roles where name = 'admin')
        and permission_id = (select id from permissions where resource = '${resource}' and action = '${action}')`;
    if (sql(`delete from role_permissions where ${where} returning 1`) !== "1") {
        throw new Error(`admin 角色本來就沒有 ${resource}:${action}，測試前提不成立`);
    }
    dropIdentityCache();
    try {
        await fn();
    } finally {
        sql(`insert into role_permissions (role_id, permission_id)
             select (select id from roles where name = 'admin'),
                    (select id from permissions where resource = '${resource}' and action = '${action}')`);
        dropIdentityCache();
    }
}

// ── 登入 ────────────────────────────────────────────────────────────────────
/** 走真的登入頁（順便測到登入流程）；密碼登入後的 passkey 升級提示一律略過 */
export async function loginAdmin(page: Page, name: AdminName) {
    // 後端登入限流每 IP 每分鐘 5 次（middleware/rate_limit.rs），測試會連續登入好幾次
    delKeys("rate_limit:auth:*");
    await page.goto("/admin/login");
    await page.fill("#name", name);
    await page.fill("#password", PASSWORD);
    await page.click('button[type="submit"]');
    const leftLogin = (u: URL) => !u.pathname.startsWith("/admin/login");
    const skip = page.getByText("略過（30 天內不再詢問）");
    await Promise.race([skip.waitFor().then(() => skip.click()), page.waitForURL(leftLogin)]);
    await page.waitForURL(leftLogin);
}

/** 會員是 OAuth 登入，測試直接用 JWT_SECRET 自簽 access_token（跟 frontend proxy 驗的是同一把） */
export async function loginMember(context: BrowserContext) {
    const memberId = sql("select id from members where name = '會員甲'");
    const token = await new SignJWT({ role: "member", sub: memberId })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(new TextEncoder().encode(env("E2E_JWT_SECRET")));
    await context.addCookies([{ name: "access_token", value: token, url: env("E2E_BASE_URL") }]);
}

// ── fixtures ────────────────────────────────────────────────────────────────
type Fixtures = {
    /** `actions.drop()` 之後所有 Server Action 請求都會被攔掉（模擬沒送達），`actions.restore()` 恢復 */
    actions: { drop(): void; restore(): void };
};

export const test = base.extend<Fixtures>({
    // 每個測試結束時檢查頁面沒有未捕捉例外（client 端 throw、hydration 失敗都會落在這）
    page: async ({ page }, provide) => {
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        await provide(page);
        expect(errors, "頁面不該有未捕捉例外").toEqual([]);
    },
    actions: async ({ page }, provide) => {
        let dropping = false;
        await page.route("**/*", (route) => {
            const req = route.request();
            if (dropping && req.method() === "POST" && req.headers()["next-action"]) {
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
