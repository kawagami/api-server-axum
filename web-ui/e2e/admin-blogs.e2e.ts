import { BLOG_A, BLOG_B, expect, loginAdmin, sql, test } from "./fixtures";

// 後台文章：寫入一律回 ActionResult —— 沒送達要顯示錯誤、送達要真的寫進 DB（ARCHITECTURE.md「API 請求分層」）。
// 每個測試都先開前台把 web-server 的快取暖起來（文章 5 分鐘、列表 1 分鐘），寫入成功後前台要立刻反映：
// 寫入後漏了清快取時 DB 是對的、前台卻要等快取過期，什麼錯都不會報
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
    await expect(page.getByText("改過一次").first(), "前台文章頁要立刻是新內容").toBeVisible();
});

test("刪除：沒送達顯示錯誤並關掉對話框，重送成功從 DB 與列表移除", async ({ page, actions }) => {
    await page.goto("/zh-TW/blogs");
    await expect(page.getByText("要刪的文章").first()).toBeVisible();

    await page.goto("/admin/blogs");
    const rowDelete = page.getByLabel("刪除 要刪的文章");
    await rowDelete.click();
    const confirm = page.getByRole("button", { name: "刪除", exact: true }).last();

    actions.drop();
    await confirm.click();
    await expect(page.getByText("刪除失敗，請稍後再試")).toBeVisible();
    await expect(page.getByText("刪除這篇文章？"), "框留著會蓋住錯誤").toBeHidden();

    actions.restore();
    await rowDelete.click();
    await confirm.click();
    await expect.poll(() => sql(`select count(*) from blogs where id = '${BLOG_B}'`)).toBe("0");
    await expect(rowDelete).toBeHidden();

    await page.goto("/zh-TW/blogs");
    await expect(page.getByText("要刪的文章"), "前台列表要立刻少掉這篇").toHaveCount(0);
});

test("編輯網址查不到文章：顯示找不到，不開空白編輯器；新增文章照樣開編輯器", async ({ page }) => {
    await page.goto(`/admin/blogs/${crypto.randomUUID()}`);
    await expect(page.getByText("找不到").first()).toBeVisible();
    await expect(page.getByLabel("Markdown 內容")).toHaveCount(0);

    await page.goto("/admin/blogs");
    await page.getByRole("button", { name: "新增文章" }).click();
    await expect(page.getByLabel("Markdown 內容")).toHaveValue("");
});

test("刪除標籤：沒送達跳錯誤 toast，重送成功 toast 帶篇數且 DB 移除", async ({ page, actions }) => {
    const taggedList = "/zh-TW/blogs?tag=cpp";
    await page.goto(taggedList);
    await expect(page.getByText("測試文章").first()).toBeVisible();

    await page.goto("/admin/blogs");
    await page.locator("summary").filter({ hasText: "管理標籤" }).click();
    await page.getByLabel("刪除 C++").click();
    const confirm = page.getByRole("button", { name: "刪除", exact: true }).last();

    actions.drop();
    await confirm.click();
    await expect(page.getByText("操作失敗，請稍後再試")).toBeVisible();

    actions.restore();
    await confirm.click();
    await expect(page.getByText("已刪除「C++」，原本用在 1 篇文章")).toBeVisible();
    expect(sql("select count(*) from tags where slug = 'cpp'")).toBe("0");
    expect(sql(`select count(*) from blog_tags where blog_id = '${BLOG_A}'`), "其他標籤還在").toBe("1");

    await page.goto(taggedList);
    await expect(page.getByText("測試文章"), "前台標籤篩選要立刻撈不到這篇").toHaveCount(0);
});

test("隱藏：前台與公開 API 都當文章不存在，編輯存檔不會變公開，再打開後原樣回來", async ({ page, actions, browser }) => {
    const api = process.env.API_URL;
    const articleUrl = `/zh-TW/blogs/${BLOG_A}`;
    const updatedAt = () => sql(`select updated_at from blogs where id = '${BLOG_A}'`);
    const isHidden = () => sql(`select hidden from blogs where id = '${BLOG_A}'`);

    // 一個開著首頁的訪客：隱藏中的文章存檔時，標題不能廣播給他
    const visitor = await (await browser.newContext()).newPage();
    const announced: string[] = [];
    visitor.on("websocket", (ws) => ws.on("framereceived", ({ payload }) => {
        if (String(payload).includes("blog_created")) announced.push(String(payload));
    }));
    const connected = visitor.waitForEvent("websocket");
    await visitor.goto("/zh-TW");
    await connected;

    await page.goto("/zh-TW/blogs");
    await expect(page.getByText("測試文章").first()).toBeVisible();
    await page.goto(articleUrl);
    await expect(page.getByRole("heading", { name: "測試文章" }).first()).toBeVisible();
    const before = updatedAt();

    await page.goto("/admin/blogs");
    const hide = page.getByLabel("隱藏 測試文章");
    await expect(hide).toBeVisible(); // 清單等資料回來才能開始攔
    actions.drop();
    await hide.click();
    await expect(page.getByText("隱藏失敗，請稍後再試")).toBeVisible();
    expect(isHidden()).toBe("f");

    actions.restore();
    await hide.click();
    const show = page.getByLabel("公開 測試文章");
    await expect(show).toBeVisible();
    await expect(page.getByText("隱藏中")).toBeVisible();
    await expect(page.getByLabel("查看公開頁：測試文章")).toBeHidden();
    expect(isHidden()).toBe("t");
    expect(updatedAt(), "切換隱藏不算更新內容").toBe(before);

    await page.goto("/zh-TW/blogs");
    await expect(page.getByText("測試文章"), "前台列表要立刻少掉這篇").toHaveCount(0);
    await page.goto(articleUrl);
    await expect(page.getByRole("heading", { name: "測試文章" }), "直接開連結也看不到").toHaveCount(0);

    expect((await page.request.get(`${api}/blogs/${BLOG_A}`)).status()).toBe(404);
    expect((await (await page.request.get(`${api}/blogs?q=測試文章`)).json()).total).toBe(0);
    expect((await (await page.request.get(`${api}/blogs/${BLOG_A}/comments`)).json()).total).toBe(0);
    const comment = await page.request.post(`${api}/blogs/${BLOG_A}/comments`, { data: { content: "不該寫得進去" } });
    expect(comment.status()).toBe(404);
    expect(await (await page.request.get(`${api}/blogs/tags/counts`)).text(), "只有隱藏文章在用的標籤不列").not.toContain("test");

    // 編輯器要讀得到原文（讀公開端點會拿到 404、開成空白，一存檔就蓋掉）
    await page.goto(`/admin/blogs/${BLOG_A}`);
    const editor = page.locator("textarea").first();
    await expect(editor).toHaveValue(/測試文章/);
    await expect(page.getByText("隱藏中")).toBeVisible();
    await editor.fill("# 測試文章\n\n隱藏時改的");
    await page.getByRole("button", { name: "存檔", exact: true }).click();
    await expect.poll(() => sql(`select markdown from blog_contents where blog_id = '${BLOG_A}'`)).toContain("隱藏時改的");
    expect(isHidden(), "存檔不能順便變公開").toBe("t");

    await page.goto("/admin/blogs");
    await show.click();
    await expect(hide).toBeVisible();
    await expect.poll(() => announced.length, "重新公開才通知訪客，隱藏時存檔那次不算").toBe(1);
    await page.goto(articleUrl);
    await expect(page.getByText("隱藏時改的").first(), "打開後立刻看得到").toBeVisible();
    await visitor.context().close();
});
