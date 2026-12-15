import { BLOG_A, BLOG_B, expect, loginAdmin, sql, test } from "./fixtures";

// 後台文章：寫入一律回 ActionResult —— 沒送達要顯示錯誤、送達要真的寫進 DB（ARCHITECTURE.md「API 請求分層」）。
// 每個測試都先開前台把 Data Cache 暖起來（文章頁 revalidate 300 秒、列表 60 秒），寫入成功後前台要立刻反映：
// 漏了 updateTag 時 DB 是對的、前台卻要等快取過期，什麼錯都不會報
test.beforeEach(async ({ page }) => {
    await loginAdmin(page, "tester");
});

test("存檔：沒送達顯示錯誤，重送成功寫入 DB 並清掉錯誤", async ({ page, actions }) => {
    await page.goto(`/zh-TW/blogs/${BLOG_A}`);
    await expect(page.getByText("hello").first()).toBeVisible();

    await page.goto(`/admin/blogs/${BLOG_A}`);
    await page.locator("textarea").first().fill("# 測試文章\n\n改過一次");
    const save = page.getByRole("button", { name: "存檔", exact: true });
    const failed = page.getByText("存檔失敗，請再試一次");

    actions.drop();
    await save.click();
    await expect(failed).toBeVisible();

    actions.restore();
    await save.click();
    await expect.poll(() => sql(`select markdown from blog_contents where blog_id = '${BLOG_A}'`)).toContain("改過一次");
    await expect(failed).toBeHidden();

    await page.goto(`/zh-TW/blogs/${BLOG_A}`);
    await expect(page.getByText("改過一次").first(), "前台文章頁要立刻是新內容（updateTag blog:id）").toBeVisible();
});

test("刪除：沒送達顯示錯誤且對話框留著，重送成功從 DB 與列表移除", async ({ page, actions }) => {
    await page.goto("/zh-TW/blogs");
    await expect(page.getByText("要刪的文章").first()).toBeVisible();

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

    await page.goto("/zh-TW/blogs");
    await expect(page.getByText("要刪的文章"), "前台列表要立刻少掉這篇（updateTag blogs）").toHaveCount(0);
});

test("移除標籤：沒送達跳錯誤 toast，重送成功 toast 帶篇數且 DB 移除", async ({ page, actions }) => {
    const taggedList = `/zh-TW/blogs?tag=${encodeURIComponent("C++")}`;
    await page.goto(taggedList);
    await expect(page.getByText("測試文章").first()).toBeVisible();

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

    await page.goto(taggedList);
    await expect(page.getByText("測試文章"), "前台標籤篩選要立刻撈不到這篇").toHaveCount(0);
});
