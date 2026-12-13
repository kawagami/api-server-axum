import { count, expect, loginMember, test } from "./fixtures";

// 會員持股：前台破壞性操作是「按兩次」確認；寫入沒送達要顯示 i18n 錯誤
test("刪除持股：沒送達顯示錯誤，重送成功 DB 少一筆並清掉錯誤", async ({ page, context, actions }) => {
    await loginMember(context);
    await page.goto("/zh-TW/portfolio");
    const before = count("portfolio");
    const failed = page.getByText("刪除失敗，請稍後再試");
    const deleteFirst = async () => {
        await page.getByRole("button", { name: "刪除", exact: true }).first().click(); // 上膛
        await page.getByRole("button", { name: "再按一次刪除" }).first().click();
    };

    actions.drop();
    await deleteFirst();
    await expect(failed).toBeVisible();

    actions.restore();
    await deleteFirst();
    await expect.poll(() => count("portfolio")).toBe(before - 1);
    await expect(failed).toBeHidden();
});
