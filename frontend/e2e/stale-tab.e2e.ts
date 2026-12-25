import type { Page } from "@playwright/test";
import { expect, RUST, test } from "./fixtures";

// 分頁開著的時候網站更新：舊檔名在新版伺服器上回 404，換頁要自動整頁重新載入，不能停在錯誤畫面
test.describe("網站更新後的舊分頁", () => {
    test.skip(!RUST, "Next.js 自己會處理");

    /** 打開聯絡頁，再讓程式檔與 /health 回 `state` 指定的結果；整頁載入（＝拿到新版）之後恢復正常 */
    async function openOldTab(page: Page) {
        const state = { files: 200, health: 200, reloads: 0 };
        await page.route("**/assets/*.js", (route) => (state.files === 200 ? route.continue() : route.fulfill({ status: state.files })));
        await page.route("**/health", (route) => route.fulfill({ status: state.health }));
        await page.goto("/zh-TW/contact");
        await page.waitForLoadState("networkidle");
        page.on("request", (r) => {
            if (!r.isNavigationRequest()) return;
            state.files = 200;
            state.reloads++;
        });
        return state;
    }
    const about = (page: Page) => page.locator('header a[href^="/zh-TW/about"]').first();
    const shown = (page: Page) => expect(page.getByRole("heading", { level: 1, name: "關於", exact: false })).toBeVisible();

    test("換頁時自動重新載入，直接到要去的那一頁", async ({ page }) => {
        const state = await openOldTab(page);
        state.files = 404;
        await about(page).click();
        await shown(page);
        await expect(page).toHaveURL(/\/zh-TW\/about$/);
        expect(state.reloads).toBe(1);
    });

    test("更新到一半伺服器沒回應：留在站內顯示錯誤，好了按重試就載入新版", async ({ page }) => {
        const state = await openOldTab(page);
        state.files = state.health = 502;
        // 帶錨點：網址沒變時要真的重新載入，不是只捲動
        await about(page).evaluate((a) => a.setAttribute("href", "/zh-TW/about#top"));
        await about(page).click();
        const retry = page.getByRole("button", { name: "重試" });
        await expect(retry).toBeVisible();
        expect(state.reloads).toBe(0);
        state.files = 404;
        state.health = 200;
        await retry.click();
        await shown(page);
        expect(state.reloads).toBe(1);
    });
});
