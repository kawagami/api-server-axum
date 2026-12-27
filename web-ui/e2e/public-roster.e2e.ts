import { expect, test } from "./fixtures";

// 排班純前端，不碰後端；守的是：填預假後自動排班會保留、排完沒有違反、復原、重新整理還在、列印不出錯、
// 分享連結打開的唯讀表與編輯中的表一致（換語系也還在）、假別不算上班也不扣休、鎖住前幾天後重排只動後面、1 日接著上個月底檢查
const KEY = "tools:roster";
const NAMES = Array.from({ length: 20 }, (_, i) => `放射師${i + 1}`);

test("排班：加人員、填預假、自動排班、重新整理後還在", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");

    await page.getByLabel(/^人員（0 位）/).fill(NAMES.join("，"));
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await expect(page.getByLabel(/^人員（20 位）/)).toBeVisible();

    // 用「休」這支筆填第一位的第一天，變成鎖定的預假
    await page.getByRole("button", { name: /^休\s+休假/ }).click();
    const firstCell = page.getByRole("button", { name: /^放射師1 \d+\/1：/ });
    await firstCell.click();
    await expect(firstCell).toHaveAccessibleName(/：休假$/);
    // 換成大夜的筆，填第二位的第三天
    await page.getByRole("button", { name: /^N\s+大夜/ }).click();
    const nightCell = page.getByRole("button", { name: /^放射師2 \d+\/3：/ });
    await nightCell.click();
    await expect(nightCell).toHaveAccessibleName(/：大夜$/);

    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText("每班人數都夠，也沒有違反任何規則。")).toBeVisible({ timeout: 15_000 });
    await expect(firstCell).toHaveAccessibleName(/：休假$/);
    await expect(nightCell).toHaveAccessibleName(/：大夜$/);
    await expect(page.getByRole("button", { name: /：未排$/ })).toHaveCount(0);

    await page.screenshot({ path: "e2e/.artifacts/roster.png", fullPage: true });

    // 復原回到排班前
    await page.getByRole("button", { name: "復原" }).click();
    await expect(page.getByText(/^還有 \d+ 格沒排/)).toBeVisible();
    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText("每班人數都夠，也沒有違反任何規則。")).toBeVisible({ timeout: 15_000 });

    const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY);
    await page.reload();
    await expect(page.getByRole("button", { name: /^放射師1 \d+\/1：/ })).toHaveAccessibleName(/：休假$/);
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), KEY)).toEqual(saved);

    // 列印走隱藏 iframe，無頭瀏覽器裡 print() 直接返回；守的是不丟例外（fixtures 會抓）
    await page.getByRole("button", { name: "列印" }).click();
});

test("排班：特休、病假原樣保留且不扣休；鎖住前 15 天後重排只動後面", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill(NAMES.join("，"));
    await page.getByRole("button", { name: "加入", exact: true }).click();

    await page.getByRole("button", { name: /^特\s+特休/ }).click();
    for (const day of [5, 6, 7]) await page.getByRole("button", { name: new RegExp(`^放射師1 \\d+/${day}：`) }).click();
    await page.getByRole("button", { name: /^病\s+病假/ }).click();
    const sick = page.getByRole("button", { name: /^放射師2 \d+\/10：/ });
    await sick.click();
    await expect(sick).toHaveAccessibleName(/：病假$/);

    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText("每班人數都夠，也沒有違反任何規則。")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: /^放射師1 \d+\/[567]：特休$/ })).toHaveCount(3);
    await expect(sick).toHaveAccessibleName(/：病假$/);
    // 每人一列：「假」欄數請假天數，休假欄照樣休滿應休天數
    const row1 = page.getByRole("row", { name: /^放射師1 / });
    await expect(row1.getByTitle("請假 3 天")).toHaveText("3");
    await expect(row1.getByTitle(/^休 (\d+) 天，應休 \1 天$/)).toBeVisible();

    // 鎖住 1～15 日，再排一次：前 15 天一格都不變
    const labels = () =>
        page.getByRole("button", { name: /^放射師\d+ \d+\/\d+：/ }).evaluateAll(els =>
            els.map(el => el.getAttribute("aria-label")!).filter(name => Number(name.split("/")[1].split("：")[0]) <= 15),
        );
    const before = await labels();
    await page.getByLabel("從 1 日鎖到").selectOption("14");
    await page.getByRole("button", { name: "鎖住", exact: true }).click();
    await expect(page.getByText(/^已鎖住 \d+ 格$/)).toBeVisible();
    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText(/^排好了/)).toBeVisible({ timeout: 15_000 });
    expect(await labels()).toEqual(before);
    // 再鎖一次沒有新的可鎖
    await page.getByRole("button", { name: "鎖住", exact: true }).click();
    await expect(page.getByText("這段沒有可以鎖的格子（都已經鎖住或還沒排）")).toBeVisible();
});

test("排班：1 日接著上個月底檢查不可接的班，自動排班也會避開", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill(NAMES.join("，"));
    await page.getByRole("button", { name: "加入", exact: true }).click();

    // 上個月最後一天放射師1 上大夜
    await page.getByRole("button", { name: "上個月" }).click();
    await page.getByRole("button", { name: /^N\s+大夜/ }).click();
    await page.getByRole("button", { name: /^放射師1 \d+\/\d+：/ }).last().click();
    await page.getByRole("button", { name: "下個月" }).click();

    // 這個月 1 日填白班 → 問題清單要報
    await page.getByRole("button", { name: /^D\s+白班/ }).click();
    const first = page.getByRole("button", { name: /^放射師1 \d+\/1：/ });
    await first.click();
    await expect(page.getByText(/^放射師1：\d+\/1 前一天大夜、當天白班/)).toBeVisible();

    // 清掉交給自動排班：1 日不會是白班或小夜
    await page.getByRole("button", { name: "清除", exact: true }).click();
    await first.click();
    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText("每班人數都夠，也沒有違反任何規則。")).toBeVisible({ timeout: 15_000 });
    await expect(first).toHaveAccessibleName(/：(休假|大夜)$/);
});

test("排班：人太少時列出哪天哪班缺人", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText(/這份班表有 \d+ 個地方要注意/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/白班少 \d+ 人（需要 [23] 人/).first()).toBeVisible();
});

test("排班：分享連結打開是同一份班表，換語系還在，壞連結有說明", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙，丙，丁，戊，己，庚，辛");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await page.getByRole("button", { name: /^休\s+休假/ }).click();
    await page.getByRole("button", { name: /^甲 \d+\/1：/ }).click();
    await page.getByRole("button", { name: /^特\s+特休/ }).click();
    await page.getByRole("button", { name: /^甲 \d+\/2：/ }).click();
    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText(/這份班表有|每班人數都夠/).first()).toBeVisible({ timeout: 15_000 });

    // 編輯中的表：甲整列的值（名稱）→ 代碼
    const CODE: Record<string, string> = { 白班: "D", 小夜: "E", 大夜: "N", 休假: "休", 特休: "特" };
    const cellNames = await page.getByRole("button", { name: /^甲 \d+\/\d+：/ }).evaluateAll(els => els.map(el => el.getAttribute("aria-label")!));
    const expected = cellNames.map(name => CODE[name.split("：")[1]]);

    await page.getByRole("button", { name: "分享連結", exact: true }).click();
    await expect(page.getByText("已複製連結")).toBeVisible();
    const url = await page.getByLabel(/^分享連結（/).inputValue();
    expect(url).toMatch(/\/zh-TW\/tools\/roster\/view#2\./);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

    // 改了表，面板就收起來（舊連結不再擺在眼前）
    await page.getByRole("button", { name: /^乙 \d+\/1：/ }).click();
    await expect(page.getByLabel(/^分享連結（/)).toHaveCount(0);

    const viewer = await context.newPage();
    await viewer.goto(url);
    await expect(viewer.getByRole("heading", { level: 1, name: /班表$/ })).toBeVisible();
    const row = viewer.getByRole("row", { name: /^甲/ });
    const cells = await row.locator("td").allTextContents();
    expect(cells.slice(0, expected.length)).toEqual(expected);
    await expect(viewer.getByRole("row")).toHaveCount(1 + 8 + 3); // 表頭 + 8 人 + 三班人數

    // 換語系：hash 要跟著走，表頭換成英文、代碼維持排班的人看到的
    await viewer.getByRole("button", { name: "EN" }).click();
    await expect(viewer).toHaveURL(/\/en\/tools\/roster\/view#2\./);
    await expect(viewer.getByRole("heading", { level: 1, name: /roster$/ })).toBeVisible();
    expect((await viewer.getByRole("row", { name: /^甲/ }).locator("td").allTextContents()).slice(0, expected.length)).toEqual(expected);

    await viewer.getByRole("button", { name: "Print" }).click();

    await viewer.goto(url.slice(0, -30));
    await viewer.reload();
    await expect(viewer.getByText("這個連結不完整或已經損壞")).toBeVisible();
});

test("排班：姓名清空到一半重新整理不掉資料；刪班別後復原不留「?」；關掉可上的班會提醒", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙，丙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await page.getByRole("button", { name: /^N\s+大夜/ }).click();
    const cell = page.getByRole("button", { name: /^甲 \d+\/2：/ });
    await cell.click();

    await page.getByLabel("姓名", { exact: true }).first().fill("");
    await page.reload();
    await expect(cell).toHaveAccessibleName(/：大夜$/);
    await expect(page.getByText("之前的存檔無法讀取")).toHaveCount(0);

    await page.getByText("1. 人員與規則").click();
    const canNight = page.getByRole("group", { name: "甲 可上的班" }).getByRole("button", { name: "N", exact: true });
    await canNight.click();
    await expect(page.getByText(/^甲：\d+\/2 排了大夜，但設定是不能上這個班$/)).toBeVisible();
    await canNight.click();

    // 再填一格讓復原有東西可退，退回去的表裡還有大夜
    await page.getByRole("button", { name: /^甲 \d+\/3：/ }).click();
    const remove = page.getByRole("row").filter({ has: page.getByLabel("大夜 平日人數") }).getByRole("button");
    await remove.click();
    await remove.click();
    await page.getByRole("button", { name: "復原" }).click();
    await expect(cell).toHaveAccessibleName(/：未排$/);
});

test("排班：同時開兩個分頁，後動的那頁不會蓋掉另一頁剛填的", async ({ page, context }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    const cell = (p: typeof page) => p.getByRole("button", { name: /^甲 \d+\/3：/ });
    await expect(cell(page)).toBeVisible();

    const other = await context.newPage();
    await other.goto("/zh-TW/tools/roster");
    await expect(cell(other)).toHaveAccessibleName(/：未排$/);

    await page.getByRole("button", { name: /^特\s+特休/ }).click();
    await cell(page).click();
    await expect(cell(other)).toHaveAccessibleName(/：特休$/);

    await other.getByRole("button", { name: "下個月" }).click();
    await other.getByRole("button", { name: "上個月" }).click();
    await expect(cell(page)).toHaveAccessibleName(/：特休$/);
});

test("排班：刪掉正拿著的筆後點格子不留「?」；上限刪掉重打不會變 15；很多假別時分享連結打得開", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙，丙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    const cell = page.getByRole("button", { name: /^甲 \d+\/3：/ });

    await page.getByRole("button", { name: /^病\s+病假/ }).click();
    const remove = page.getByRole("row").filter({ has: page.getByLabel("病假 代碼") }).getByRole("button");
    await remove.click();
    await remove.click();
    await cell.click();
    await expect(cell).toHaveAccessibleName(/：休假$/);

    const limit = page.getByLabel(/最多連續上班天數/);
    await limit.press("End");
    await limit.press("Backspace");
    await limit.pressSequentially("5");
    await expect(limit).toHaveValue("5");
    await limit.fill("");
    await limit.blur();
    await expect(limit).toHaveValue("5");

    for (let i = 0; i < 7; i++) await page.getByRole("button", { name: "新增假別" }).click();
    await page.getByRole("button", { name: "假", exact: true }).last().click();
    await cell.click();
    await page.getByRole("button", { name: "分享連結", exact: true }).click();
    const viewer = await context.newPage();
    await viewer.goto(await page.getByLabel(/^分享連結（/).inputValue());
    await expect(viewer.getByRole("row", { name: /^甲/ }).locator("td").nth(2)).toHaveText("假");
});

test("排班：瀏覽器存不進資料時一直看得到警告、可以直接下載備份，存得進去後警告消失", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙，丙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    const warning = page.getByRole("alert").filter({ hasText: "這個瀏覽器存不進資料" });
    await expect(page.getByRole("button", { name: /^甲 \d+\/1：/ })).toBeVisible();
    await expect(warning).toHaveCount(0);

    await page.evaluate(() => {
        const w = window as unknown as { realSetItem: Storage["setItem"] };
        w.realSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = () => {
            throw new DOMException("full", "QuotaExceededError");
        };
    });
    await page.getByRole("button", { name: /^甲 \d+\/1：/ }).click();
    // 人在下方的班表，警告也要在畫面裡
    await page.getByRole("button", { name: /^丙 \d+\/1：/ }).scrollIntoViewIfNeeded();
    await expect(warning).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: "e2e/.artifacts/roster-save-failed.png" });
    const [download] = await Promise.all([
        page.waitForEvent("download"),
        warning.getByRole("button", { name: "下載備份檔" }).click(),
    ]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    const backup = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    expect(Object.values<{ cells: Record<string, string[]> }>(backup.sheets)[0].cells[backup.staff[0].id][0]).toBe("OFF");

    await page.evaluate(() => {
        Storage.prototype.setItem = (window as unknown as { realSetItem: Storage["setItem"] }).realSetItem;
    });
    await page.getByRole("button", { name: /^乙 \d+\/1：/ }).click();
    await expect(warning).toHaveCount(0);
});

test("排班：讀不出來的存檔沒另存成功前，不會被新表蓋掉", async ({ page }) => {
    await page.addInitScript((key) => {
        localStorage.setItem(key, "{壞掉的存檔");
        const real = Storage.prototype.setItem;
        const w = window as unknown as { full: boolean };
        w.full = true;
        Storage.prototype.setItem = function (k: string, v: string) {
            if (w.full && k === `${key}:broken`) throw new DOMException("full", "QuotaExceededError");
            real.call(this, k, v);
        };
    }, KEY);
    await page.goto("/zh-TW/tools/roster");
    await expect(page.getByRole("alert").filter({ hasText: "這個瀏覽器存不進資料" })).toBeVisible();
    const stored = (key: string) => page.evaluate((k) => localStorage.getItem(k), key);
    expect(await stored(KEY)).toBe("{壞掉的存檔");

    await page.evaluate(() => { (window as unknown as { full: boolean }).full = false; });
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await expect.poll(() => stored(KEY)).toContain("甲");
    expect(await stored(`${KEY}:broken`)).toBe("{壞掉的存檔");
});
