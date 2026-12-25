import { expect, test } from "./fixtures";

// 數獨純前端，不碰後端；守的是：鍵盤與按鍵都能填、重新整理後進度還在、靠提示解得完、每日一題跨頁一致
const KEY = "games:sudoku";

const saved = (page: import("@playwright/test").Page, mode: "free" | "daily") =>
    page.evaluate(([key, m]) => JSON.parse(localStorage.getItem(key)!).games[m], [KEY, mode] as const);

test("數獨：鍵盤填數字與筆記、復原、重新整理後接著玩", async ({ page }) => {
    await page.goto("/zh-TW/games/sudoku");
    await page.getByRole("button", { name: /^初級/ }).click();
    const board = page.getByRole("grid", { name: "數獨盤面" });
    await expect(board.getByRole("gridcell")).toHaveCount(81);

    // 一進盤面焦點就在第一個空格
    const cell = board.locator('[aria-selected="true"]');
    await expect(cell).toBeFocused();
    await expect(cell).toHaveAccessibleName(/空格$/);
    await page.keyboard.press("Shift+Digit4");
    await expect(cell).toHaveAccessibleName(/筆記 4$/);
    await page.keyboard.press("7");
    await expect(cell).toHaveText("7");
    await page.keyboard.press("u");
    await expect(cell).toHaveAccessibleName(/筆記 4$/);
    await page.keyboard.press("Backspace");
    await expect(cell).toHaveAccessibleName(/空格$/);

    // 自動筆記：一次寫滿、一次復原
    await page.getByRole("button", { name: /^自動筆記/ }).click();
    await expect(cell).toHaveAccessibleName(/筆記 [\d ]+$/);
    await expect(page.getByRole("button", { name: /^填 1，還差 \d 個$/ })).toContainText(/剩\d/);
    await page.keyboard.press("u");
    await expect(cell).toHaveAccessibleName(/空格$/);

    // 滑鼠按數字鍵盤也一樣
    await page.getByRole("button", { name: /^填 7，/ }).click();
    await expect(cell).toHaveText("7");
    const before = await saved(page, "free");

    await page.reload();
    await page.getByRole("button", { name: /^繼續上一題（初級/ }).click();
    const after = await saved(page, "free");
    expect(after.givens).toBe(before.givens);
    expect(after.values).toBe(before.values);

    // 做到一半換題要按兩次
    await page.getByRole("button", { name: "回選單" }).click();
    await page.getByRole("button", { name: /^中級/ }).click();
    await page.getByRole("button", { name: /放棄做到一半的題目/ }).click();
    await expect(board).toBeVisible();
    expect((await saved(page, "free")).difficulty).toBe("medium");
});

test("數獨：暫停會蓋住盤面並停錶", async ({ page }) => {
    await page.clock.install();
    await page.goto("/zh-TW/games/sudoku");
    await page.getByRole("button", { name: /^初級/ }).click();
    const timer = page.getByRole("timer");
    // 裝了假時鐘後真實時間仍會流動，只比相對變化，不寫死秒數
    const seconds = async () => Number((await timer.innerText()).split(":")[1]);
    await page.clock.runFor("00:05");
    await expect.poll(seconds).toBeGreaterThanOrEqual(5);
    await page.getByRole("button", { name: "暫停" }).click();
    await expect(page.getByRole("grid")).toBeHidden();
    const paused = await timer.innerText();
    await page.clock.runFor("01:00");
    await expect(timer).toHaveText(paused);
    await page.getByRole("button", { name: "繼續" }).first().click();
    await page.clock.runFor("00:02");
    await expect(timer).not.toHaveText(paused);
    expect(await seconds()).toBeLessThan(30);
});

// 提示接在按鍵下面時，375 寬以下的手機看不到「填入」；日文的難度名稱曾把暫停鈕擠出畫面
for (const loc of ["zh-TW", "ja", "en"]) {
    test(`數獨：小手機（${loc}）不用捲動就看得到盤面、按鍵與提示`, async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        await page.goto(`/${loc}/games/sudoku`);
        await page.locator("main section").first().getByRole("button").click();
        const bar = page.getByRole("timer").locator("xpath=../..");
        await expect(page.getByRole("grid")).toBeInViewport({ ratio: 1 });
        for (const b of await bar.getByRole("button").all()) await expect(b).toBeInViewport({ ratio: 1 });
        const hint = page.locator("button:has(svg.lucide-lightbulb)");
        await expect(hint).toBeInViewport({ ratio: 1 });
        await hint.click();
        const actions = page.locator('[aria-live="polite"] button');
        await expect(actions).toHaveCount(2);
        for (const b of await actions.all()) await expect(b).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("grid")).toBeInViewport({ ratio: 1 });
    });
}

test("數獨：每日一題靠提示解完，記錄成績、不能重做", async ({ page }) => {
    await page.goto("/zh-TW/games/sudoku");
    await page.getByRole("button", { name: "開始今天的題目" }).click();
    const board = page.getByRole("grid");
    const first = (await saved(page, "daily")).givens as string;

    // 故意填錯：提示要先指出錯的那格
    const wrong = board.locator('[aria-selected="true"]');
    await page.keyboard.press("h");
    const answer = Number((await page.locator('[aria-live="polite"] p').innerText()).match(/\d/)![0]);
    await page.keyboard.press(String((answer % 9) + 1));
    await page.keyboard.press("h");
    await expect(page.getByText("標起來的這格填錯了。")).toBeVisible();
    await page.getByRole("button", { name: "擦掉" }).click();
    await expect(wrong).toHaveAccessibleName(/空格$/);
    await expect(wrong).toBeFocused();

    const done = page.getByRole("heading", { name: "完成了！" });
    for (let i = 0; i < 81 && !(await done.isVisible()); i++) {
        await page.keyboard.press("h");
        await page.getByRole("button", { name: "填入" }).click();
    }
    await expect(done).toBeVisible();
    await expect(page.getByText("連續 1 天")).toBeVisible();

    await page.getByRole("button", { name: "回選單" }).first().click();
    await expect(page.getByText(/^今天完成了：/)).toBeVisible();
    await expect(page.getByRole("button", { name: "開始今天的題目" })).toHaveCount(0);

    // 清掉存檔重開（等於換一台裝置）：同一天是同一題
    await page.evaluate(key => localStorage.removeItem(key), KEY);
    await page.goto("/ja/games/sudoku");
    await page.getByRole("button", { name: "今日の問題を始める" }).click();
    expect((await saved(page, "daily")).givens).toBe(first);
});

test("數獨：填數字有音效，靜音後沒有、重新整理後仍是靜音", async ({ page }) => {
    await page.addInitScript(() => {
        const w = window as unknown as { tones: number };
        w.tones = 0;
        const start = OscillatorNode.prototype.start;
        OscillatorNode.prototype.start = function (when) { w.tones++; return start.call(this, when); };
    });
    const tones = () => page.evaluate(() => (window as unknown as { tones: number }).tones);
    await page.goto("/zh-TW/games/sudoku");
    await page.getByRole("button", { name: /^初級/ }).click();
    await expect(page.locator('[aria-selected="true"]')).toBeFocused();
    expect(await tones()).toBe(0);
    await page.keyboard.press("1");
    expect(await tones()).toBeGreaterThan(0);

    await page.getByRole("button", { name: "靜音" }).click();
    const before = await tones();
    await page.locator('[aria-selected="true"]').focus();
    await page.keyboard.press("Backspace");
    await page.keyboard.press("2");
    expect(await tones()).toBe(before);
    await page.reload();
    await expect(page.getByRole("button", { name: "開啟音效" })).toBeVisible();
});
