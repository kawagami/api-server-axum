import { count, expect, holdRequests, isAction, loginMember, sql, test } from "./fixtures";

// 會員飲食紀錄：前台破壞性操作是「按兩次」確認；寫入沒送達要顯示 i18n 錯誤

test("編輯：等伺服器時表單不收、儲存鈕一直是進行中，存好才關", async ({ page, context }) => {
    await loginMember(context);
    await page.goto("/zh-TW/food-log");
    await page.getByRole("button", { name: "編輯「牛肉麵」" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("金額").fill("1234");
    const save = dialog.locator('button[type="submit"]');
    const action = await holdRequests(page, isAction);
    await save.click();
    await action.reached;
    await page.waitForTimeout(300);
    await expect(save).toHaveAttribute("aria-busy", "true");
    action.release();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "編輯「牛肉麵」" })).toContainText("1,234");
    expect(sql("select amount from food_log_entries where item = '牛肉麵'")).toBe("1234");
});

test("刪除：沒送達時那筆自動回來並顯示錯誤，重送成功 DB 少一筆", async ({ page, context, actions }) => {
    await loginMember(context);
    await page.goto("/zh-TW/food-log");
    const before = count("food_log_entries");
    const entry = page.getByRole("button", { name: "編輯「豆漿」" });
    const remove = async () => {
        await entry.click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("button", { name: "刪除", exact: true }).click(); // 上膛
        await dialog.getByRole("button", { name: "再按一次刪除" }).click();
    };

    await expect(entry).toBeVisible(); // 先等清單載完，不然擋掉的是載入
    actions.drop();
    await remove();
    await expect(page.getByText("儲存失敗")).toBeVisible();
    await expect(entry).toBeVisible();
    expect(count("food_log_entries")).toBe(before);

    actions.restore();
    await remove();
    await expect.poll(() => count("food_log_entries")).toBe(before - 1);
    await expect(entry).toHaveCount(0);
});
