import { BLOG_A, count, expect, test } from "./fixtures";

// 訪客留言：公開端寫入（web-server 會轉發訪客 IP）
test("留言：沒送達顯示 i18n 錯誤，重送成功出現在列表並清空輸入框", async ({ page, actions }) => {
    await page.goto(`/zh-TW/blogs/${BLOG_A}`);
    const before = count("blog_comments");
    const box = page.getByPlaceholder("留下你的想法…");
    const submit = page.getByRole("button", { name: "送出留言" });
    const failed = page.getByText("送出失敗，請稍後再試");
    await box.fill("訪客留言測試");

    actions.drop();
    await submit.click();
    await expect(failed).toBeVisible();

    actions.restore();
    await submit.click();
    await expect(page.getByText("訪客留言測試")).toBeVisible();
    await expect(failed).toBeHidden();
    await expect(box).toHaveValue("");
    expect(count("blog_comments")).toBe(before + 1);
});
