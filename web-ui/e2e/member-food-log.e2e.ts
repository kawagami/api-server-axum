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

test("寫入成功但重抓失敗：說已儲存、不說失敗，重新載入後看得到，DB 只多一筆", async ({ page, context }) => {
    await loginMember(context);
    await page.goto("/zh-TW/food-log");
    const before = count("food_log_entries");
    await page.getByRole("button", { name: "新增品項" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("品項").fill("重抓測試");
    await page.route("**/member/food_log/summary", (route) => route.abort());
    await dialog.locator('button[type="submit"]').click();

    const notice = page.getByRole("alert").filter({ hasText: "已儲存，但畫面還沒更新" });
    await expect(notice).toBeVisible();
    await expect(dialog, "表單要關，不然會再送一次").toBeHidden();
    await expect(page.getByText("儲存失敗")).toHaveCount(0);
    expect(count("food_log_entries")).toBe(before + 1);

    await page.unroute("**/member/food_log/summary");
    await notice.getByRole("button", { name: "重新載入" }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.getByRole("button", { name: "編輯「重抓測試」" })).toBeVisible();
    sql("delete from food_log_entries where item = '重抓測試'");
});

test("補記 100 天前：超過後端單次查詢上限也重抓得到", async ({ page, context }) => {
    await loginMember(context);
    await page.goto("/zh-TW/food-log");
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(Date.now() - 100 * 86_400_000);
    await page.getByRole("button", { name: "新增品項" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("日期").fill(day);
    await dialog.getByLabel("品項").fill("補記測試");
    await dialog.locator('button[type="submit"]').click();
    await expect(page.getByRole("button", { name: "編輯「補記測試」" })).toBeVisible();
    await expect(page.getByText("已儲存，但畫面還沒更新")).toHaveCount(0);
    sql("delete from food_log_entries where item = '補記測試'");
});

test("頁面開著過午夜：日期跟著換成今天；自己選過的日期不動", async ({ page, context }) => {
    const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(Date.now() + offset * 86_400_000);
    await page.clock.install({ time: new Date(`${day(-1)}T23:59:00+08:00`) });
    await loginMember(context);
    await page.goto("/zh-TW/food-log");
    const date = page.getByLabel("日期").first();
    await expect(date).toHaveValue(day(-1));
    const reload = page.waitForResponse((r) => r.url().endsWith("/member/food_log/summary"));
    // 換日後別快轉太多：讀取的 35 秒逾時也跟著假時鐘走
    await page.clock.runFor("01:20");
    await expect(date).toHaveValue(day(0));
    await reload; // 頂端的「今天」花費要重算

    await date.fill(day(-3));
    await page.clock.fastForward("24:00:00");
    await expect(date).toHaveValue(day(-3));
});
