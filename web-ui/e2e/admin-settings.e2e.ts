import { expect, loginAdmin, sql, test } from "./fixtures";
import type { Page } from "@playwright/test";

// 設定 API 以實際型別收送（數字、布林、JSON）：前端送出去、後端存進 DB、重新整理讀回來要是同一個值
test.beforeEach(async ({ page }) => {
    await loginAdmin(page, "tester");
});

const stored = (key: string) => sql(`select value from app_settings where key = '${key}'`);

/** 改一個設定欄位並按該欄的儲存，等「已儲存」出現 */
async function saveSetting(page: Page, key: string, value: string) {
    const field = page.locator(`#setting-${key}`);
    const card = page.locator("div.rounded-lg.p-4", { has: field });
    if ((await field.evaluate((el) => el.tagName)) === "SELECT") await field.selectOption(value);
    else await field.fill(value);
    await card.getByRole("button", { name: "儲存" }).click();
    await expect(card.getByText("已儲存")).toBeVisible();
}

test("設定頁：數字與布林存檔後 DB 與重新整理後的值一致", async ({ page }) => {
    await page.goto("/admin/settings");
    await expect(page.locator("#setting-image_client_quality")).toHaveValue("80");
    await expect(page.locator("#setting-image_client_compress")).toHaveValue("true");

    await saveSetting(page, "image_client_quality", "75");
    await saveSetting(page, "image_client_compress", "false");
    expect(stored("image_client_quality")).toBe("75");
    expect(stored("image_client_compress")).toBe("false");

    await page.reload();
    await expect(page.locator("#setting-image_client_quality")).toHaveValue("75");
    await expect(page.locator("#setting-image_client_compress")).toHaveValue("false");

    await saveSetting(page, "image_client_quality", "80");
    await saveSetting(page, "image_client_compress", "true");
});

test("平台頁：功能開關在「全部」與清單兩種形狀之間來回", async ({ page }) => {
    // torrents 沒有前台路由：關掉它不會讓之後的 smoke 撞到 404（web-server 會快取開關 1 分鐘）
    const picker = page.locator("div.rounded-lg.p-4", { has: page.getByText("enabled_features", { exact: true }) });
    const allMode = page.getByLabel("全部啟用（含未來新增的功能）");
    const torrents = page.getByRole("button", { name: /Torrent 下載/ });
    const save = async () => {
        await picker.getByRole("button", { name: "儲存" }).click();
        await expect(picker.getByText("有未儲存的變更")).toBeHidden();
    };

    await page.goto("/admin/platform");
    await expect(allMode).toBeChecked();
    try {
        await allMode.uncheck();
        await expect(torrents).toHaveAttribute("aria-pressed", "true");
        await torrents.click();
        await save();
        const value = JSON.parse(stored("enabled_features")) as string[];
        expect(value).toContain("blog");
        expect(value).not.toContain("torrents");

        await page.reload();
        await expect(allMode).not.toBeChecked();
        await expect(torrents).toHaveAttribute("aria-pressed", "false");
    } finally {
        // 後端把設定快取在記憶體，直接改 DB 不會生效 —— 一定要走 API 改回去
        await page.goto("/admin/platform");
        if (!(await allMode.isChecked())) {
            await allMode.check();
            await save();
        }
    }
    expect(stored("enabled_features")).toBe("all");
});

test("設定頁：有未儲存的變更時，換頁先確認並列出是哪些", async ({ page }) => {
    await page.goto("/admin/settings");
    const field = page.locator("#setting-image_client_quality");
    const before = await field.inputValue();
    const dialog = page.getByRole("dialog", { name: "離開設定頁？" });
    const leave = () => page.locator('aside a[href="/admin/passkeys"]').first().click();

    await field.fill("42");
    await page.getByRole("button", { name: /^上移/ }).last().click();
    await leave();
    await expect(dialog).toContainText("首頁功能卡片");
    await dialog.getByRole("button", { name: "取消" }).click();
    await expect(page).toHaveURL(/\/admin\/settings$/);
    await expect(field, "取消後改到一半的值還在").toHaveValue("42");

    // 改回原值就不算未儲存，剩首頁卡片那一項還是要攔
    await field.fill(before);
    await leave();
    await expect(dialog).toContainText("首頁功能卡片");
    await dialog.getByRole("button", { name: "離開", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/passkeys$/);
});
