import { BLOG_A, expect, loginAdmin, sql, test } from "./fixtures";

test("側欄：可同時展開多組，換頁與重新整理都記得", async ({ page }) => {
    await loginAdmin(page, "tester");
    const nav = page.locator("aside").first();
    const group = (name: string) => nav.getByRole("button", { name, exact: true });

    await page.goto("/admin/blogs");
    await expect(group("內容")).toHaveAttribute("aria-expanded", "true");
    await group("觀測").click();
    await expect(group("內容"), "開別組不會收掉這組").toHaveAttribute("aria-expanded", "true");
    await nav.getByRole("link", { name: "系統日誌" }).click();
    await expect(page).toHaveURL(/\/admin\/logs$/);
    await expect(group("內容")).toHaveAttribute("aria-expanded", "true");

    await group("內容").click();
    await page.reload();
    await expect(group("觀測")).toHaveAttribute("aria-expanded", "true");
    await expect(group("內容"), "收掉的也要記得").toHaveAttribute("aria-expanded", "false");
});

test("麵包屑：詳情頁顯示名稱，離開後不殘留", async ({ page }) => {
    await loginAdmin(page, "tester");
    const crumbs = page.getByRole("navigation", { name: "麵包屑" });
    const title = sql(`select title from blog_contents where blog_id = '${BLOG_A}' and locale = 'zh-TW'`);

    await page.goto(`/admin/blogs/${BLOG_A}`);
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText(title);
    await expect(page.getByRole("link", { name: "看公開頁" })).toHaveAttribute("href", `/zh-TW/blogs/${BLOG_A}`);
    await crumbs.getByRole("link", { name: "文章" }).click();
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText("文章");

    await page.goto(`/admin/members/${sql("select id from members where name = '會員甲'")}`);
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText("會員甲");
});
