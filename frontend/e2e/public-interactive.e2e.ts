import { expect, test } from "./fixtures";

// 前台打後端的互動：排班走 Server Action → 公開 API；N 人房走 WebSocket 協定（protocol/games-wire.md）
test("排班：產生指定天數的班表", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.fill("#roster-name", "甲,乙,丙,丁");
    await page.getByRole("button", { name: "新增人員" }).click();
    await page.fill("#roster-days", "7");
    await page.getByRole("button", { name: "開始自動排班" }).click();
    await expect(page.getByText("第 7 天").first()).toBeVisible();
    await expect(page.getByText("排班失敗，請稍後再試")).toBeHidden();
});

for (const { game, lobby, needPlayers } of [
    { game: "avalon", lobby: "阿瓦隆大廳", needPlayers: "需 7–10 人" },
    { game: "farm", lobby: "農場大廳", needPlayers: "需 2–4 人" },
]) {
    test(`${game}：建房進等待房、人數不足不能開局、離開回大廳`, async ({ page }) => {
        const create = page.getByRole("button", { name: "建立房間" });
        await page.goto(`/zh-TW/games/${game}`);
        await expect(page.getByRole("heading", { name: lobby })).toBeVisible();
        await page.getByLabel("暱稱").fill("測試員");
        // 阿瓦隆的特殊角色會改變人數門檻：門檻由後端算好放在 room_update
        if (game === "avalon") await page.getByLabel(/莫德雷/).check();
        await create.click();

        const leave = page.getByRole("button", { name: "離開" });
        await expect(leave).toBeVisible();
        const start = page.getByRole("button", { name: needPlayers });
        await expect(start).toBeDisabled();
        await expect(page.locator("main li", { hasText: "測試員" })).toBeVisible();
        if (game === "avalon") await expect(page.getByText("莫德雷", { exact: true })).toBeVisible();

        await leave.click();
        await expect(create).toBeVisible();
    });
}
