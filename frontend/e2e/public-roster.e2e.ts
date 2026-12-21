import { expect, test } from "./fixtures";

// 排班純前端，不碰後端；守的是：填預假後自動排班會保留、排完沒有違反、復原、重新整理還在、列印不出錯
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

test("排班：人太少時列出哪天哪班缺人", async ({ page }) => {
    await page.goto("/zh-TW/tools/roster");
    await page.getByLabel(/^人員（0 位）/).fill("甲，乙");
    await page.getByRole("button", { name: "加入", exact: true }).click();
    await page.getByRole("button", { name: "自動排班" }).click();
    await expect(page.getByText(/這份班表有 \d+ 個地方要注意/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/白班少 \d+ 人（需要 [23] 人/).first()).toBeVisible();
});
