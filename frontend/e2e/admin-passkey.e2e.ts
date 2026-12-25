import type { CDPSession, Page } from "@playwright/test";
import { expect, holdRequests, isPageLoad, loginAdmin, PASSWORD, resetRateLimit, sql, test } from "./fixtures";

// Passkey 全流程：用 Chromium 的虛擬驗證器（CDP WebAuthn）代替指紋 / 臉部辨識，後端照樣真的驗簽章。
// 只測得到「我們的程式」：真裝置的系統視窗、autofill 選單、跨裝置同步不在範圍內。

/** 裝一支「使用者永遠馬上按同意」的驗證器，回傳 authenticatorId */
async function plugAuthenticator(cdp: CDPSession): Promise<string> {
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
            protocol: "ctap2",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
        },
    });
    return authenticatorId;
}

const holdAdminNavigation = (page: Page) =>
    holdRequests(page, (r) => isPageLoad(r, "/admin"));

/** 等 React 把「太早恢復」畫出來的時間，之後才斷言還在進行中 */
const settle = (page: Page) => page.waitForTimeout(300);

/** 先離開後台再清：後台首頁還在抓資料的話，拿到 401 會自己跳去登入頁，跟測試的換頁互撞 */
async function leaveAndClearCookies(page: Page) {
    await page.goto("/robots.txt");
    await page.context().clearCookies();
}

const passkeyCount = () => sql("select count(*) from user_passkeys");

// 後端把設定快取在記憶體，直接改 DB 不會生效，要走平台頁存檔。origin 含埠，預設值是 next dev 的 3000
async function setRpOrigin(page: Page) {
    await page.goto("/admin/platform");
    const origin = page.locator("#webauthn-rp-origin");
    if ((await origin.inputValue()) === process.env.E2E_BASE_URL) return;
    await origin.fill(process.env.E2E_BASE_URL!);
    await page.locator("div.rounded-lg.p-4", { has: origin }).getByRole("button", { name: "儲存" }).click();
    await expect(page.getByText("已儲存，即時生效")).toBeVisible();
}

test.afterEach(() => {
    sql("delete from user_passkeys");
});

test("Passkey：建立、按鈕登入、帳號欄自動填入登入，按鈕都撐到換頁完成", async ({ page, context }) => {
    await loginAdmin(page, "tester");
    await setRpOrigin(page);
    await context.clearCookies();
    resetRateLimit("auth");
    resetRateLimit("webauthn");

    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");

    let authenticatorId = "";
    await test.step("密碼登入後建立 Passkey", async () => {
        await page.goto("/admin/login");
        await page.evaluate(() => localStorage.clear()); // loginAdmin 按過「略過」，會記 30 天
        await page.fill("#name", "tester");
        await page.fill("#password", PASSWORD);
        await page.click('button[type="submit"]');
        await expect(page.getByRole("heading", { name: "建立 Passkey" })).toBeVisible();

        authenticatorId = await plugAuthenticator(cdp);
        const navigation = await holdAdminNavigation(page);
        await page.getByRole("button", { name: "建立 Passkey" }).click();
        await navigation.reached;
        await settle(page);
        await expect(page.getByRole("button", { name: "進入後台中…" })).toHaveAttribute("aria-busy", "true");
        expect(passkeyCount()).toBe("1");
        navigation.release();
        await expect(page).toHaveURL(/\/admin$/);
    });

    // 虛擬驗證器會自動完成 autofill 那條路（真瀏覽器要使用者點選）：測按鈕前先拔掉，頁面掛好再插回
    await test.step("按「使用 Passkey 登入」", async () => {
        const { credentials } = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
        expect(credentials).toHaveLength(1);
        await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
        await leaveAndClearCookies(page);

        // 沒有驗證器時瀏覽器回報不支援 autofill，頁面不會發挑戰，沒有請求可等；等載完（含 hydration）即可
        await page.goto("/admin/login", { waitUntil: "networkidle" });
        authenticatorId = await plugAuthenticator(cdp);
        await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: credentials[0] });
        await settle(page);
        await expect(page, "插回驗證器不該自己登入，否則沒測到按鈕").toHaveURL(/\/admin\/login$/);

        const navigation = await holdAdminNavigation(page);
        await page.getByRole("button", { name: "使用 Passkey 登入" }).click();
        await navigation.reached;
        await settle(page);
        // 密碼那顆不能跟著轉：只有使用者按的那顆是進行中
        await expect(page.locator('button[aria-busy="true"]')).toHaveText("登入中…");
        await expect(page.locator('button[type="submit"]')).not.toHaveAttribute("aria-busy");
        navigation.release();
        await expect(page).toHaveURL(/\/admin$/);
    });

    await test.step("帳號欄自動填入", async () => {
        await leaveAndClearCookies(page);
        const verify = await holdRequests(page, (r) => r.url().endsWith("/passkey/login/finish"));
        const navigation = await holdAdminNavigation(page);
        await page.goto("/admin/login");
        await verify.reached;
        await expect(page.getByRole("button", { name: "驗證中…" })).toHaveAttribute("aria-busy", "true");
        verify.release();
        await navigation.reached;
        await settle(page);
        await expect(page.locator('button[aria-busy="true"]')).toHaveText("登入中…");
        navigation.release();
        await expect(page).toHaveURL(/\/admin$/);
    });
});
