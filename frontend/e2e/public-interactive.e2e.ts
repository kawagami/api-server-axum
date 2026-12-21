import { expect, test } from "./fixtures";

// 前台打後端的互動：N 人房走 WebSocket 協定（protocol/games-wire.md）。排班已改純前端，見 public-roster.e2e.ts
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
