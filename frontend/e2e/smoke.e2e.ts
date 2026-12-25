import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { adminEndpoint, RUST, expect, loginAdmin, loginMember, test } from "./fixtures";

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

// 語系直接從 messages/ 掃（新增語系自動納入）；各語系 error boundary 的標題也從那裡讀
const MESSAGES = path.join(__dirname, "..", "messages");
const LOCALES = readdirSync(MESSAGES).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();
const errorTitle = (locale: string): string =>
    JSON.parse(readFileSync(path.join(MESSAGES, `${locale}.json`), "utf8")).Error.title;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// error boundary 的標題：後台 components/admin/admin-error-boundary.tsx、前台各語系 Error.title、Next 內建
const ERROR_MARKERS = new RegExp(["頁面載入失敗", "Application error", ...LOCALES.map(errorTitle)].map(escape).join("|"));

async function visit(page: Page, url: string) {
    // 缺翻譯時 next-intl 印 console.error（client 元件在瀏覽器、server 元件在 web.log，後者由 run.sh 檢查）
    const missing: string[] = [];
    page.on("console", (m) => {
        if (m.type() === "error" && m.text().includes("MISSING_MESSAGE")) missing.push(m.text());
    });
    const res = await page.goto(url);
    // rust-frontend 的資料由瀏覽器抓，要等抓完才看得到有沒有錯。一直停不下來 = 重複抓個不停（輪詢都隔好幾秒，不會誤判）
    if (RUST) await page.waitForLoadState("networkidle", { timeout: 15_000 });
    expect(res?.status(), `${url} HTTP 狀態`).toBeLessThan(400);
    await expect(page.locator("body")).not.toContainText(ERROR_MARKERS);
    expect(missing, `${url} 缺翻譯`).toEqual([]);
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
        // 沒帶關鍵字的搜尋由 api/torrents.ts 直接回空清單，rust-frontend 沒有 Route Handler 可打
        const handlers = routes("api/admin", "route.ts").filter((url) => !RUST || !url.endsWith("/torrents/search"));
        expect(handlers.length).toBeGreaterThan(0);
        for (const url of handlers) {
            const res = await page.request.get(adminEndpoint(url.replace("/api/admin/", "")));
            expect(res.status(), `${url} HTTP 狀態`).toBe(200);
            await res.json();
        }
    });
});

test.describe("前台頁面（會員登入）", () => {
    test.beforeEach(async ({ context }) => {
        await loginMember(context);
    });
    for (const locale of LOCALES) {
        for (const url of routes("[locale]/(public)", "page.tsx").map((u) => u.replace("[locale]", locale))) {
            test(url, async ({ page }) => visit(page, url));
        }
    }
});
