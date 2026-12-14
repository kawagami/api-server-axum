import {
    adminId,
    expect,
    giveMemberRefreshTokenOnly,
    loginAdmin,
    memberRefreshJti,
    PASSWORD,
    redis,
    resetRateLimit,
    submitAdminLogin,
    test,
} from "./fixtures";

// 認證與導頁：都是「壞了不會報錯、只會把人踢出去或送錯地方」的路徑

test.describe("後台登入", () => {
    test("未登入開後台頁：導去登入頁帶 redirect，登入後回到原頁", async ({ page }) => {
        // query 也要帶回去；用真的篩選欄位（useFilterUrl 寫回網址時會丟掉不認得的 key）
        await page.goto("/admin/vocab?language=ja");
        await expect(page).toHaveURL(/\/admin\/login\?redirect=%2Fadmin%2Fvocab%3Flanguage%3Dja$/);
        await submitAdminLogin(page, "tester");
        await expect(page).toHaveURL(/\/admin\/vocab\?language=ja$/);
    });

    for (const target of ["//evil.example/x", "https://evil.example/x", "/admin/login"]) {
        test(`redirect=${target}：登入後落在 /admin，不會跳出站外或轉回登入頁`, async ({ page }) => {
            await page.goto(`/admin/login?redirect=${encodeURIComponent(target)}`);
            await submitAdminLogin(page, "tester");
            await expect(page).toHaveURL((u) => u.origin === new URL(process.env.E2E_BASE_URL!).origin && u.pathname === "/admin");
        });
    }

    test("密碼錯誤：顯示錯誤、清空密碼欄、留在登入頁", async ({ page }) => {
        resetRateLimit("auth");
        await page.goto("/admin/login");
        await page.fill("#name", "tester");
        await page.fill("#password", `${PASSWORD}-wrong`);
        await page.click('button[type="submit"]');
        await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toBeVisible();
        await expect(page.locator("#password")).toHaveValue("");
        await expect(page).toHaveURL(/\/admin\/login/);
    });

    test("已登入再開登入頁：直接送回 redirect 指的頁面", async ({ page }) => {
        await loginAdmin(page, "tester");
        await page.goto("/admin/login?redirect=%2Fadmin%2Fblogs");
        await expect(page).toHaveURL(/\/admin\/blogs$/);
    });
});

test.describe("後台 token 續期（libs/token-refresh.ts 每 50 分鐘一次）", () => {
    test("時間到自動續期，session cookie 換新、人還在後台", async ({ page, context }) => {
        await page.clock.install();
        await loginAdmin(page, "tester");
        const before = (await context.cookies()).find((c) => c.name === "session")?.value;
        // 後端 JWT 的 iat 以秒計，同一秒內換發會拿到一模一樣的 token
        await page.waitForTimeout(1100);

        const refreshed = page.waitForResponse((r) => r.url().endsWith("/api/auth/refresh"));
        await page.clock.runFor("50:00");
        expect((await refreshed).status()).toBe(200);
        const after = (await context.cookies()).find((c) => c.name === "session")?.value;
        expect(after).toBeTruthy();
        expect(after).not.toBe(before);
        await expect(page).not.toHaveURL(/\/admin\/login/);
    });

    test("session 已被撤銷：續期失敗就整頁導回登入頁", async ({ page }) => {
        await page.clock.install();
        await loginAdmin(page, "editor");
        redis("del", `user:login:${adminId("editor")}`);
        await page.clock.runFor("50:00");
        await expect(page).toHaveURL(/\/admin\/login/);
    });
});

test.describe("會員", () => {
    test("沒登入開會員頁：導去登入頁帶 redirect", async ({ page }) => {
        await page.goto("/zh-TW/portfolio");
        await expect(page).toHaveURL(/\/zh-TW\/login\?redirect=%2Fzh-TW%2Fportfolio$/);
    });

    // proxy.ts 續期後靠 req.cookies.set + next-intl 轉發 request header 讓「同一次 render」讀到新 token；
    // 升 Next / next-intl 後必跑這條（ARCHITECTURE.md「認證」）
    test("access_token 過期只剩 refresh_token：proxy 續期後同一次 render 就是登入狀態", async ({ page, context }) => {
        const oldJti = await giveMemberRefreshTokenOnly(context);
        const res = await page.goto("/zh-TW/portfolio");
        expect(res?.status()).toBe(200);
        await expect(page).toHaveURL(/\/zh-TW\/portfolio$/);
        // 種子的兩筆持股（member-portfolio 會刪掉一筆，這裡不假設剩哪筆）
        await expect(page.getByText(/^(2330|0050)/).first()).toBeVisible();

        const cookies = await context.cookies();
        expect(cookies.find((c) => c.name === "access_token")?.value, "response 要寫回新的 access_token").toBeTruthy();
        expect(memberRefreshJti(), "後端要輪換 refresh token 的 jti").not.toBe(oldJti);
    });
});
