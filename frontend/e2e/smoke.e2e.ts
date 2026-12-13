import { readdirSync } from "node:fs";
import path from "node:path";
import { expect, loginAdmin, loginMember, test } from "./fixtures";

// 冒煙：所有不帶動態參數的頁面逐頁開一次 —— server 端打後端（server-only 資料層）丟錯會落到 error boundary，
// client 端 throw / hydration 失敗由 fixtures 的 pageerror 檢查接。路由直接從 app/ 掃，新頁面自動納入。
const APP = path.join(__dirname, "..", "app");

/** 列出 dir 底下 page.tsx / route.ts 對應的網址；略過動態段（[locale] 除外，由呼叫端代入）與 route group */
function routes(dir: string, file: "page.tsx" | "route.ts"): string[] {
    return readdirSync(path.join(APP, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => path.basename(f) === file)
        .map((f) => path.dirname(f).split(path.sep).filter((s) => s !== "."))
        .filter((segs) => !segs.some((s) => s.startsWith("[")))
        .map((segs) => segs.filter((s) => !s.startsWith("(")).join("/"))
        .map((rest) => `/${dir.replace(/\/?\([^)]*\)/g, "")}${rest ? `/${rest}` : ""}`.replace(/\/+$/, ""))
        .sort();
}

// error boundary 的標題：後台 components/admin/admin-error-boundary.tsx、前台 messages/zh-TW.json 的 Error.title、Next 內建
const ERROR_MARKERS = /頁面載入失敗|發生錯誤|Application error/;

async function visit(page: import("@playwright/test").Page, url: string) {
    const res = await page.goto(url);
    expect(res?.status(), `${url} HTTP 狀態`).toBeLessThan(400);
    await expect(page.locator("body")).not.toContainText(ERROR_MARKERS);
}

test.describe("後台頁面", () => {
    const authFile = path.join(__dirname, ".artifacts", "admin-state.json");
    test.beforeAll(async ({ browser }) => {
        // browser.newContext 也會套 test.use 的選項：storageState 要明講空的，不然它去讀這裡還沒寫出來的檔
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        await loginAdmin(await ctx.newPage(), "tester");
        await ctx.storageState({ path: authFile });
        await ctx.close();
    });
    test.use({ storageState: authFile });

    for (const url of routes("admin/(main)", "page.tsx")) {
        test(url, async ({ page }) => visit(page, url));
    }

    test("後台 Route Handler（GET）", async ({ page }) => {
        const handlers = routes("api/admin", "route.ts");
        expect(handlers.length).toBeGreaterThan(0);
        for (const url of handlers) {
            const res = await page.request.get(url);
            expect(res.status(), `${url} HTTP 狀態`).toBe(200);
            await res.json();
        }
    });
});

test.describe("前台頁面（會員登入）", () => {
    test.beforeEach(async ({ context }) => {
        await loginMember(context);
    });
    for (const url of routes("[locale]/(public)", "page.tsx").map((u) => u.replace("[locale]", "zh-TW"))) {
        test(url, async ({ page }) => visit(page, url));
    }
});
