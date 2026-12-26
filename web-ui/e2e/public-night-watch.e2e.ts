import { expect, test } from "./fixtures";

// 規則由 engine/game.test.ts 守；這裡守瀏覽器那一半：3D 開得起來、鍵盤滑鼠有反應、暫停放開滑鼠、離開後回到原頁
const KEY = "games:night-watch";
// 測試機沒有顯示卡，用軟體算圖
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }, viewport: { width: 900, height: 560 } });

test("荒原守夜：開始、丟火瓶、開槍、暫停、離開", async ({ page }) => {
    await page.goto("/zh-TW/games/night-watch");
    await page.waitForLoadState("networkidle");
    // 引擎要按下才載：進頁面時不該下載
    expect(await page.evaluate(() => performance.getEntriesByType("resource").some((r) => /Stage-/.test(r.name)))).toBe(false);
    await page.getByRole("button", { name: "開始守夜" }).click();
    await expect(page.getByText(/^離天黑 \d+ 秒$/)).toBeVisible({ timeout: 20_000 });
    const locked = () => page.evaluate(() => document.pointerLockElement?.tagName ?? null);
    await expect.poll(locked).toBe("CANVAS");

    const value = (name: string) => page.locator("dt", { hasText: name }).last().locator("xpath=following-sibling::dd[1]");
    await expect(value("火瓶")).toHaveText("3");
    await page.keyboard.press("KeyQ");
    await expect(value("火瓶")).toHaveText("2");
    await page.mouse.down({ button: "right" });
    await page.waitForTimeout(800);
    await page.mouse.down();
    await expect(value("步槍")).toHaveText("5 / 18");
    await page.mouse.up();
    await page.mouse.up({ button: "right" });

    await page.keyboard.press("KeyP");
    const pause = page.getByRole("dialog", { name: "暫停" });
    await expect(pause).toBeVisible();
    await expect.poll(locked).toBeNull();
    await pause.getByRole("slider").fill("0.8");
    await pause.getByRole("button", { name: "聲音：開" }).click();
    await expect(pause.getByRole("button", { name: "聲音：關" })).toBeVisible();
    await pause.getByRole("button", { name: "繼續" }).click();
    await expect(pause).toBeHidden();
    await expect.poll(locked).toBe("CANVAS");

    await page.keyboard.press("KeyP");
    await pause.getByRole("button", { name: "離開" }).click();
    await expect(page.locator("canvas")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "開始守夜" })).toBeVisible();
    expect(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!), KEY)).toEqual({ best: 0, sensitivity: 0.8 });

    // 再開一次：上一次的畫面與聲音有收乾淨，才開得起來；靜音要記得
    await page.getByRole("button", { name: "開始守夜" }).click();
    await expect(page.getByText(/^離天黑 \d+ 秒$/)).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("KeyP");
    await expect(pause.getByRole("button", { name: "聲音：關" })).toBeVisible();
});

test.describe("手機", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 700 } });
    test("荒原守夜：沒有滑鼠的裝置提示改用電腦", async ({ page }) => {
        await page.goto("/ja/games/night-watch");
        await expect(page.getByText("パソコンで開いてください", { exact: false })).toBeVisible();
        await expect(page.getByRole("button", { name: "夜番を始める" })).toHaveCount(0);
    });
});
