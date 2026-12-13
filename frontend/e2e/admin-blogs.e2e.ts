import { BLOG_A, BLOG_B, expect, loginAdmin, sql, test } from "./fixtures";

// 後台文章：寫入一律回 ActionResult —— 沒送達要顯示錯誤、送達要真的寫進 DB（ARCHITECTURE.md「API 請求分層」）
test.beforeEach(async ({ page }) => {
    await loginAdmin(page, "tester");
});

test("存檔：沒送達顯示錯誤，重送成功寫入 DB 並清掉錯誤", async ({ page, actions }) => {
    await page.goto(`/admin/blogs/${BLOG_A}`);
    await page.locator("textarea").first().fill("# 測試文章\n\n改過一次");
    const save = page.getByRole("button", { name: "存檔", exact: true });
    const failed = page.getByText("存檔失敗，請再試一次");

    actions.drop();
    await save.click();
    await expect(failed).toBeVisible();

    actions.restore();
    await save.click();
    await expect.poll(() => sql(`select markdown from blogs where id = '${BLOG_A}'`)).toContain("改過一次");
    await expect(failed).toBeHidden();
});

test("刪除：沒送達顯示錯誤且對話框留著，重送成功從 DB 與列表移除", async ({ page, actions }) => {
    await page.goto("/admin/blogs");
    const rowDelete = page.getByLabel("刪除 要刪的文章");
    await rowDelete.click();
    const confirm = page.getByRole("button", { name: "刪除", exact: true }).last();

    actions.drop();
    await confirm.click();
    await expect(page.getByText("刪除失敗，請稍後再試")).toBeVisible();
    await expect(page.getByText("刪除這篇文章？")).toBeVisible();

    actions.restore();
    await confirm.click();
    await expect.poll(() => sql(`select count(*) from blogs where id = '${BLOG_B}'`)).toBe("0");
    await expect(rowDelete).toBeHidden();
});

test("移除標籤：沒送達跳錯誤 toast，重送成功 toast 帶篇數且 DB 移除", async ({ page, actions }) => {
    await page.goto("/admin/blogs");
    await page.locator("summary").filter({ hasText: "可改名" }).click();
    await page.getByLabel("刪除 C++").click();
    const confirm = page.getByRole("button", { name: "移除", exact: true });

    actions.drop();
    await confirm.click();
    await expect(page.getByText("操作失敗，請稍後再試")).toBeVisible();

    actions.restore();
    await confirm.click();
    await expect(page.getByText("已從 1 篇文章移除「C++」")).toBeVisible();
    expect(sql(`select array_to_string(tags, ',') from blogs where id = '${BLOG_A}'`)).not.toContain("C++");
});
