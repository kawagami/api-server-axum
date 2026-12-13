import { adminId, count, expect, loginAdmin, redis, test, withoutAdminPermission } from "./fixtures";

// 一般 admin（editor）：後端 403 的原因要原樣顯示，不能被通用文案蓋掉；session 被撤銷要導回登入頁
test.beforeEach(async ({ page }) => {
    await loginAdmin(page, "editor");
});

test("單字上下架：沒送達、後端 403、成功三種結果", async ({ page, actions }) => {
    await page.goto("/admin/vocab");
    const toggle = page.locator("table button", { hasText: /^(下架|上架)$/ }).first();
    const before = await toggle.textContent();
    const alerts = page.locator('[role="alert"]');

    actions.drop();
    await toggle.click();
    await expect(page.getByText("上下架失敗，請稍後再試")).toBeVisible();
    actions.restore();

    await withoutAdminPermission("vocab", "update", async () => {
        await toggle.click();
        await expect(alerts.filter({ hasText: "權限不足" })).toBeVisible();
        await expect(toggle).toHaveText(before!);
    });

    await toggle.click();
    await expect(toggle).not.toHaveText(before!);
    await expect(page.getByText("上下架失敗，請稍後再試")).toBeHidden();
});

test("刪訊息：後端 403 顯示原因，補回權限後刪除成功", async ({ page }) => {
    await page.goto("/admin/messages");
    const before = count("messages");
    const deleteFirst = async () => {
        await page.locator("table button", { hasText: /^刪除$/ }).first().click();
        await page.getByRole("button", { name: "刪除", exact: true }).last().click();
    };

    await withoutAdminPermission("message", "delete", async () => {
        await deleteFirst();
        await expect(page.locator('[role="alert"]').filter({ hasText: "權限不足" })).toBeVisible();
        expect(count("messages")).toBe(before);
    });

    await page.reload();
    await deleteFirst();
    await expect.poll(() => count("messages")).toBe(before - 1);
});

test("session 被撤銷：下一個寫入導回登入頁並帶 redirect", async ({ page }) => {
    await page.goto("/admin/vocab");
    const toggle = page.locator("table button", { hasText: /^(下架|上架)$/ }).first();
    await toggle.waitFor();
    redis("del", `user:login:${adminId("editor")}`);
    await toggle.click();
    await expect(page).toHaveURL(/\/admin\/login\?redirect=%2Fadmin%2Fvocab/);
});
