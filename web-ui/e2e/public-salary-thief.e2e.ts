import { expect, test } from "./fixtures";

// 規則由 engine/rules.test.ts 守；這裡守瀏覽器那一半：按住會被抓、結果圖、挑戰連結帶同一天、月薪換算、離開
const KEY = "games:salary-thief";
const PAGE = "/zh-TW/games/salary-thief";

test("薪水小偷：從挑戰連結開始、被抓、存圖、換算、把同一天丟回去", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`${PAGE}#d=7.99999`);
    await expect(page.getByText("有人偷了 NT$99,999，換你！")).toBeVisible();
    // 封面與分享預覽圖真的看得到
    const cover = page.getByRole("img", { name: "上班族在辦公桌上煮火鍋", exact: false });
    await expect.poll(() => cover.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1200);
    const preview = await page.locator('meta[property="og:image"]').first().getAttribute("content");
    const image = await page.request.get(new URL(preview!).pathname);
    expect(image.headers()["content-type"]).toBe("image/webp");
    await page.getByRole("button", { name: "上班打卡" }).click();
    const canvas = page.getByLabel("薪水小偷遊戲畫面", { exact: false });
    await expect(canvas).toBeVisible();

    // 一直按著空白鍵，第一個老闆（約 5 秒後）就會抓到
    await page.keyboard.down("Space");
    const result = page.getByRole("dialog", { name: "今天的結果" });
    await expect(result).toBeVisible({ timeout: 20_000 });
    await page.keyboard.up("Space");
    await expect(result.getByRole("status")).toHaveText(/^還差 NT\$[\d,]+ 才贏$/);
    const card = result.getByRole("img", { name: /^偷回 NT\$\d+，稱號：/ });
    await expect.poll(() => card.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight])).toEqual([1080, 1350]);

    const { best } = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)!) as { best: number }, KEY);
    expect(best).toBeGreaterThan(0);
    await result.getByRole("spinbutton", { name: "你的月薪" }).fill("80000");
    await expect(result.getByText(`等於真的偷回 ${best * 2} 元`)).toBeVisible();

    const download = page.waitForEvent("download");
    await result.getByRole("button", { name: "存結果圖" }).click();
    expect((await download).suggestedFilename()).toBe("薪水小偷.png");
    await result.getByRole("button", { name: "挑戰朋友" }).click();
    await expect(result.getByRole("status")).toContainText("已複製挑戰連結");
    expect(new URL(await page.evaluate(() => navigator.clipboard.readText())).hash).toBe(`#d=7.${best}`);

    // 再一局：結果收掉、可以離開，紀錄留在介紹頁
    await result.getByRole("button", { name: "再偷一天" }).click();
    await expect(result).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(`最高紀錄 NT$${best}`)).toBeVisible();
});

test.describe("手機", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 667 } });
    test("薪水小偷：手指按住也會被抓，靜音會記住", async ({ page }) => {
        await page.goto(PAGE);
        await page.getByRole("button", { name: "上班打卡" }).tap();
        const mute = page.getByRole("button", { name: "靜音" });
        await mute.tap();
        await expect(mute).toHaveAttribute("aria-pressed", "true");
        const cdp = await page.context().newCDPSession(page);
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 180, y: 400 }] });
        const result = page.getByRole("dialog", { name: "今天的結果" });
        await expect(result).toBeVisible({ timeout: 20_000 });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await expect(result.getByRole("button", { name: "再偷一天" })).toBeInViewport();
        await page.getByRole("button", { name: "離開" }).tap();
        await page.getByRole("button", { name: "上班打卡" }).tap();
        await expect(mute).toHaveAttribute("aria-pressed", "true");
    });
});
