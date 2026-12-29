import { expect, loginAdmin, test } from "./fixtures";

// 第一次載入就依 URL 抓資料的頁面：切換後寫回 query，重新整理要停在同一個條件；亂填的值退回預設
test.beforeEach(async ({ page }) => {
    await loginAdmin(page, "tester");
});

test("圖片頁：分類 tab 同步 ?status=", async ({ page }) => {
    const tab = (name: RegExp) => page.getByRole("button", { name });
    const shows = (key: string) => page.locator(`main img[src*="${key}"]`);

    await page.goto("/admin/images");
    await expect(tab(/^全部/)).toHaveAttribute("aria-pressed", "true");
    await tab(/^未使用/).click();
    await expect(page).toHaveURL(/\/admin\/images\?status=unused$/);

    await page.reload();
    await expect(tab(/^未使用/)).toHaveAttribute("aria-pressed", "true");
    await expect(shows("e2e-unused")).toHaveCount(1);
    await expect(shows("e2e-active")).toHaveCount(0);

    await tab(/^全部/).click();
    await expect(page).toHaveURL(/\/admin\/images$/);

    await page.goto("/admin/images?status=bogus");
    await expect(tab(/^全部/)).toHaveAttribute("aria-pressed", "true");
});

test("指標頁：時間範圍同步 ?hours=", async ({ page }) => {
    const range = (h: number) => page.getByRole("button", { name: h === 24 ? "24 小時" : `${h / 24} 天` });

    await page.goto("/admin/metrics");
    await expect(range(24)).toHaveAttribute("aria-pressed", "true");
    await range(72).click();
    await expect(page).toHaveURL(/\/admin\/metrics\?hours=72$/);

    await page.reload();
    await expect(range(72)).toHaveAttribute("aria-pressed", "true");

    await range(24).click();
    await expect(page).toHaveURL(/\/admin\/metrics$/);

    await page.goto("/admin/metrics?hours=5");
    await expect(range(24)).toHaveAttribute("aria-pressed", "true");
});
