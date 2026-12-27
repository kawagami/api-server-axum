import { count, expect, loginAdmin, resetRateLimit, sql, test } from "./fixtures";

// 聯絡表單：contact/actions.ts → publicApi → web-server 轉送（帶訪客 IP，後端靠它限流）
test("聯絡表單：送出寫進 DB、後台看得到，同一 IP 第 6 則被限流", async ({ page }) => {
    resetRateLimit("messages");
    await page.goto("/zh-TW/contact");
    const before = count("messages");
    const content = page.locator("#content");
    const submit = page.getByRole("button", { name: "送出留言" });

    await page.locator("#name").fill("E2E 訪客");
    await content.fill("聯絡表單測試 1");
    await submit.click();
    await expect(page.getByText("留言已送出，謝謝你！")).toBeVisible();
    await expect.poll(() => count("messages")).toBe(before + 1);
    expect(sql("select name from messages where content = '聯絡表單測試 1'")).toBe("E2E 訪客");

    // 後端每 IP 每分鐘 5 則（middleware/rate_limit.rs）：再送 4 則都成功，第 6 則要顯示限流文案
    for (let i = 2; i <= 5; i++) {
        await content.fill(`聯絡表單測試 ${i}`);
        await submit.click();
        await expect.poll(() => count("messages")).toBe(before + i);
    }
    await content.fill("聯絡表單測試 6");
    await submit.click();
    await expect(page.getByText("送出太頻繁，請稍後再試")).toBeVisible();
    await expect(content, "失敗時打的字要留著").toHaveValue("聯絡表單測試 6");
    expect(count("messages")).toBe(before + 5);
    resetRateLimit("messages");

    await loginAdmin(page, "tester");
    await page.goto("/admin/messages");
    await expect(page.getByText("聯絡表單測試 1")).toBeVisible();
});

test("聯絡表單：只填空白不會送出，顯示提示", async ({ page }) => {
    await page.goto("/zh-TW/contact");
    const before = count("messages");
    // textarea 有 required，瀏覽器會擋空字串；全空白能通過 required，要由 action 的 trim 擋
    await page.locator("#content").fill("   ");
    await page.getByRole("button", { name: "送出留言" }).click();
    await expect(page.getByText("請輸入留言內容")).toBeVisible();
    expect(count("messages")).toBe(before);
});

test("聯絡表單：網路慢、JS 還沒載完就打字，字不會消失、也送得出去", async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\.js(\?|$)/, async (route) => {
        // 只擋主程式；head 裡同步載入的 theme.js 擋住的話整頁都出不來
        if (!route.request().url().includes("/theme.js")) await gate;
        await route.fallback();
    });
    await page.goto("/zh-TW/contact", { waitUntil: "commit" });
    const content = page.locator("#content");
    await content.pressSequentially("JS 載完前打的字");
    // 這時按送出不能把內容接到網址後面、整頁重來
    await page.getByRole("button", { name: "送出留言" }).click();
    await expect(content).toHaveValue("JS 載完前打的字");
    expect(new URL(page.url()).search).toBe("");
    await content.focus();
    release();
    await expect.poll(() => content.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$")))).toBe(true);
    await expect(content).toHaveValue("JS 載完前打的字");
    await expect(content).toBeFocused();

    resetRateLimit("messages");
    await page.getByRole("button", { name: "送出留言" }).click();
    await expect(page.getByText("留言已送出，謝謝你！")).toBeVisible();
    expect(sql("select count(*) from messages where content = 'JS 載完前打的字'")).toBe("1");
});
