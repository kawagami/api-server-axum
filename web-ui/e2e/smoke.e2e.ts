import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, loginAdmin, loginMember, test } from "./fixtures";

// 冒煙：所有不帶動態參數的頁面逐頁開一次 —— 載入資料丟錯會落到錯誤畫面，
// 沒接住的例外由 fixtures 的 pageerror 檢查接。路由直接從 app/ 掃，新頁面自動納入。
// ⚠ 這支會同時跑好幾個（playwright.config.ts 的 pages），只能看頁面，不能改資料；會改的寫到別支。
const APP = path.join(__dirname, "..", "app");

/** 列出 dir 底下 page.tsx 對應的網址；略過動態段（[locale] 除外，由呼叫端代入）與 route group */
function routes(dir: string): string[] {
    return readdirSync(path.join(APP, dir), { recursive: true, encoding: "utf8" })
        .filter((f) => path.basename(f) === "page.tsx")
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

// error boundary 的標題：後台 components/admin/admin-error-boundary.tsx、前台各語系 Error.title
const ERROR_MARKERS = new RegExp(["頁面載入失敗", ...LOCALES.map(errorTitle)].map(escape).join("|"));

/** 缺翻譯時 use-intl 印 console.error（部落格由 Rust 產生，缺的在 web.log，由 run.sh 檢查） */
function watchMissing(page: Page): string[] {
    const missing: string[] = [];
    page.on("console", (m) => {
        if (m.type() === "error" && m.text().includes("MISSING_MESSAGE")) missing.push(m.text());
    });
    return missing;
}

async function visit(page: Page, url: string) {
    const missing = watchMissing(page);
    const res = await page.goto(url);
    // 資料由瀏覽器抓，要等抓完才看得到有沒有錯。一直停不下來 = 重複抓個不停（輪詢都隔好幾秒，不會誤判）
    await page.waitForLoadState("networkidle", { timeout: 15_000 });
    expect(res?.status(), `${url} HTTP 狀態`).toBeLessThan(400);
    await expect(page.locator("body")).not.toContainText(ERROR_MARKERS);
    expect(missing, `${url} 缺翻譯`).toEqual([]);
}

test.describe("後台頁面", () => {
    const authFile = path.join(__dirname, ".artifacts", `admin-state-${process.env.TEST_PARALLEL_INDEX}.json`);
    test.beforeAll(async ({ browser }) => {
        // browser.newContext 也會套 test.use 的選項：storageState 要明講空的，不然它去讀這裡還沒寫出來的檔
        const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
        await loginAdmin(await ctx.newPage(), "tester");
        await ctx.storageState({ path: authFile });
        await ctx.close();
    });
    test.use({ storageState: authFile });

    for (const url of routes("admin/(main)")) {
        test(url, async ({ page }) => visit(page, url));
    }

    // web-server 轉給後端的白名單（src/admin.rs 的 ADMIN_PATHS）漏一個，那一頁就只剩 404
    test("後台讀取端點都有放行", async ({ page }) => {
        for (const path of ["games", "ws/connections", "metrics", "metrics/containers", "stats/visitors?days=7", "logs", "audit_logs", "images", "torrents", "torrents/storage"]) {
            const res = await page.request.get(`/api/backend/admin/${path}`);
            expect(res.status(), `${path} HTTP 狀態`).toBe(200);
            await res.json();
        }
    });
});

// 翻譯依頁拆開下載：直接打開沒問題，不代表從別頁換過來也有
test("站內換頁會帶到新頁面的翻譯", async ({ page }) => {
    const missing = watchMissing(page);
    await page.goto("/ja");
    await page.waitForLoadState("networkidle"); // React 接手前點連結是一般跳頁
    const reloads: string[] = [];
    page.on("load", () => { reloads.push(page.url()); });
    for (const path of ["/games", "/games/colony", "/tools", "/tools/roster", "/vocab", "/games", "/games/sudoku", "/blogs", ""]) {
        await page.locator(`a[href="/ja${path}"]`).first().evaluate((a: HTMLElement) => a.click());
        await expect(page).toHaveURL(new RegExp(`/ja${path}$`));
        await page.waitForLoadState("networkidle");
        await expect(page.locator("main")).not.toContainText(ERROR_MARKERS);
    }
    expect(missing).toEqual([]);
    expect(reloads, "中途沒有整頁重新載入").toEqual([]);
});

test.describe("前台頁面（會員登入）", () => {
    test.beforeEach(async ({ context }) => {
        await loginMember(context);
    });
    for (const locale of LOCALES) {
        for (const url of routes("[locale]/(public)").map((u) => u.replace("[locale]", locale))) {
            test(url, async ({ page }) => visit(page, url));
        }
    }
});
