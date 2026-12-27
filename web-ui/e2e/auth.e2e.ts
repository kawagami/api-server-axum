import {
    adminId,
    expect,
    giveMemberRefreshTokenOnly,
    holdRequests,
    isAction,
    isPageLoad,
    loginAdmin,
    loginMember,
    memberRefreshTtls,
    PASSWORD,
    redis,
    recordBusy,
    resetRateLimit,
    settle,
    submitAdminLogin,
    waitTokenRefresh,
    test,
    type AdminName,
} from "./fixtures";
import type { BrowserContext, Page } from "@playwright/test";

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

    // 登入 API 回來之後還有「查 passkey」與「換頁」兩段等待，按鈕若先恢復成「登入」，看起來就像沒按到
    test("登入成功到換頁完成之間：按下的按鈕一直是進行中", async ({ page }) => {
        resetRateLimit("auth");
        const passkeyCheck = await holdRequests(page, isAction);
        const navigation = await holdRequests(page, (r) => isPageLoad(r, "/admin"));
        await page.goto("/admin/login");
        await page.fill("#name", "tester");
        await page.fill("#password", PASSWORD);
        const submit = page.locator('button[type="submit"]');
        await submit.click();

        await passkeyCheck.reached;
        await page.waitForTimeout(300); // 等 React 把登入 API 的結果畫完，才看得到「太早恢復」
        await expect(submit).toHaveAttribute("aria-busy", "true");
        const busy = await recordBusy(page);
        passkeyCheck.release();

        // 按下就離開頁面，click 要等新頁到才算完成：先放行再等它
        const skipped = page.getByText("略過（30 天內不再詢問）").click();
        await navigation.reached;
        await settle();
        navigation.release();
        await skipped;
        await expect(page).toHaveURL(/\/admin$/);
        expect(await busy.last()).toEqual(["button:進入後台中…"]);
    });

    test("不問 passkey 直接換頁時：登入按鈕撐到換頁完成", async ({ page }) => {
        resetRateLimit("auth");
        await page.addInitScript(() => localStorage.setItem("passkey_prompt_dismissed_at", String(Date.now())));
        const navigation = await holdRequests(page, (r) => isPageLoad(r, "/admin"));
        await page.goto("/admin/login");
        await page.fill("#name", "tester");
        await page.fill("#password", PASSWORD);
        const submit = page.locator('button[type="submit"]');
        const busy = await recordBusy(page);
        await submit.click();
        await navigation.reached;
        await settle();
        navigation.release();
        await expect(page).toHaveURL(/\/admin$/);
        expect(await busy.last()).toEqual(["submit:登入中…"]);
    });

    test("JS 還沒載完就送出：密碼不會出現在網址", async ({ browser }) => {
        const context = await browser.newContext({ javaScriptEnabled: false });
        const page = await context.newPage();
        await page.goto("/admin/login?redirect=%2Fadmin%2Fblogs");
        // 登入表單由 JS 畫出來：沒有 JS 時只說明需要 JS
        expect(await page.locator("noscript").innerText()).toContain("JavaScript");
        await expect(page.locator("form")).toHaveCount(0);
        await context.close();
    });

    test("已登入再開登入頁：直接送回 redirect 指的頁面", async ({ page }) => {
        await loginAdmin(page, "tester");
        await page.goto("/admin/login?redirect=%2Fadmin%2Fblogs");
        await expect(page).toHaveURL(/\/admin\/blogs$/);
    });
});

test.describe("登出", () => {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
        test(`後台（寬 ${viewport.width}）：按下就顯示登出中，撐到登入頁出現`, async ({ page, context }) => {
            await page.setViewportSize(viewport);
            await loginAdmin(page, "tester");
            if (viewport.width < 640) await page.getByRole("button", { name: "開啟選單" }).click();
            const action = await holdRequests(page, isAction);
            await page.getByRole("button", { name: "登出" }).click();
            await action.reached;
            await expect(page.getByRole("button", { name: "登出中…" })).toHaveAttribute("aria-busy", "true");
            action.release();
            await expect(page).toHaveURL(/\/admin\/login$/);
            expect((await context.cookies()).find((c) => c.name === "session")).toBeUndefined();
        });

        test(`會員（寬 ${viewport.width}）：按下就顯示登出中，撐到登入頁出現`, async ({ page, context }) => {
            await page.setViewportSize(viewport);
            await loginMember(context);
            await page.goto("/zh-TW/about");
            const desktop = viewport.width >= 1024;
            await page.getByRole("button", { name: desktop ? "開啟會員選單" : "開啟導覽選單" }).click();
            const action = await holdRequests(page, isAction);
            await page.getByRole("button", { name: "登出" }).click();
            await action.reached;
            // 桌面下拉在滑鼠移開時會收起來：登出期間要撐著，不然看不到「登出中…」
            await page.mouse.move(5, viewport.height - 5);
            await page.waitForTimeout(300);
            const busy = page.getByRole("button", { name: "登出中…" });
            await expect(busy).toBeVisible();
            await expect(busy).toHaveAttribute("aria-busy", "true");
            action.release();
            await expect(page).toHaveURL(/\/zh-TW\/login$/);
            expect((await context.cookies()).find((c) => c.name === "access_token")).toBeUndefined();
            await expect(page.locator("#mobile-nav"), "手機選單不該還蓋在登入頁上").toHaveCount(0);
        });
    }

    test("沒送達：後台與會員都顯示失敗、人還在原頁，恢復後可再登出", async ({ page, context, actions }) => {
        await loginAdmin(page, "tester");
        actions.drop();
        await page.getByRole("button", { name: "登出" }).click();
        await expect(page.getByText("登出失敗，請檢查網路後再試")).toBeVisible();
        await expect(page).toHaveURL(/\/admin$/);
        actions.restore();
        await page.getByRole("button", { name: "登出" }).click();
        await expect(page).toHaveURL(/\/admin\/login$/);

        await loginMember(context);
        await page.goto("/zh-TW/about");
        await page.getByRole("button", { name: "開啟會員選單" }).click();
        actions.drop();
        await page.getByRole("button", { name: "登出" }).click();
        await expect(page.getByText("登出失敗，請檢查網路後再試")).toBeVisible();
        await expect(page).toHaveURL(/\/zh-TW\/about$/);
        actions.restore();
        await page.getByRole("button", { name: "登出" }).click();
        await expect(page).toHaveURL(/\/zh-TW\/login$/);
    });
});

test.describe("後台 token 續期（libs/token-refresh.ts：開頁先續一次，之後每 50 分鐘）", () => {
    // 裝時鐘要在登入前；等開頁那次續期完成，之後撥的時間才是從它算起
    async function login(page: Page, name: AdminName) {
        await page.clock.install();
        const first = waitTokenRefresh(page);
        await loginAdmin(page, name);
        expect((await first).status()).toBe(200);
        // 後端 JWT 的 iat 以秒計，同一秒內換發會拿到一模一樣的 token；也讓下一輪計時排好
        await page.waitForTimeout(1100);
    }
    const sessionOf = async (context: BrowserContext) => (await context.cookies()).find((c) => c.name === "session")?.value;

    test("時間到自動續期，session cookie 換新、人還在後台", async ({ page, context }) => {
        await login(page, "tester");
        const before = await sessionOf(context);
        const refreshed = waitTokenRefresh(page);
        await page.clock.runFor("50:00");
        expect((await refreshed).status()).toBe(200);
        const after = await sessionOf(context);
        expect(after).toBeTruthy();
        expect(after).not.toBe(before);
        await expect(page).not.toHaveURL(/\/admin\/login/);
    });

    test("重新整理就先續一次：不會等到 token 過期後才輪到", async ({ page, context }) => {
        await login(page, "tester");
        const before = await sessionOf(context);
        const refreshed = waitTokenRefresh(page);
        await page.reload();
        expect((await refreshed).status()).toBe(200);
        expect(await sessionOf(context)).not.toBe(before);
    });

    test("後端暫時故障：留在原頁，一分鐘後再試", async ({ page }) => {
        await login(page, "tester");
        await page.route("**/api/auth/refresh", (route) => route.fulfill({ status: 502, body: "{}" }));
        const failed = waitTokenRefresh(page);
        await page.clock.runFor("50:00");
        expect((await failed).status()).toBe(502);
        await page.waitForTimeout(300);
        await expect(page).not.toHaveURL(/\/admin\/login/);

        await page.unroute("**/api/auth/refresh");
        const retried = waitTokenRefresh(page);
        await page.clock.runFor("01:00");
        expect((await retried).status()).toBe(200);
    });

    test("session 已被撤銷：續期失敗就整頁導回登入頁", async ({ page }) => {
        await login(page, "editor");
        redis("del", `user:login:${adminId("editor")}`);
        await page.clock.runFor("50:00");
        await expect(page).toHaveURL(/\/admin\/login/);
    });
});

test.describe("會員", () => {
    test("沒登入開會員頁：導去登入頁帶 redirect", async ({ page }) => {
        await page.goto("/zh-TW/food-log");
        await expect(page).toHaveURL(/\/zh-TW\/login\?redirect=%2Fzh-TW%2Ffood-log$/);
    });

    // 續期在 web-server/src/member.rs：換到新 token 後同一個請求就要用新的
    test("access_token 過期只剩 refresh_token：伺服器續期後同一次請求就是登入狀態", async ({ page, context }) => {
        const oldJti = await giveMemberRefreshTokenOnly(context);
        const res = await page.goto("/zh-TW/food-log");
        expect(res?.status()).toBe(200);
        await expect(page).toHaveURL(/\/zh-TW\/food-log$/);
        // 種子的兩筆飲食紀錄（member-food-log 會刪掉一筆，這裡不假設剩哪筆）
        await expect(page.getByRole("button", { name: /牛肉麵|豆漿/ }).first()).toBeVisible();

        const cookies = await context.cookies();
        expect(cookies.find((c) => c.name === "access_token")?.value, "response 要寫回新的 access_token").toBeTruthy();
        const ttls = memberRefreshTtls();
        expect([...ttls.keys()].some((jti) => jti !== oldJti), "後端要發新的 jti").toBe(true);
        expect(ttls.get(oldJti) ?? 0, "舊的只剩 60 秒寬限").toBeLessThanOrEqual(60);
    });

    // 2026-12-19 線上事故（Brave）：上一頁 / 下一頁時 Chromium 會直接用 HTTP 快取、過期也不驗證。
    // 轉址的 307 沒帶 Cache-Control 就會被存起來：未登入時留下的「food-log → login」在登入後
    // 被拿來用，登入頁（已登入）導回 food-log 又吃到同一筆快取 → ERR_TOO_MANY_REDIRECTS
    test("上一頁回到會員頁：不會吃到未登入時快取的轉址而無限互跳", async ({ browser }) => {
        // fixtures 的 page 有 page.route（攔圖片），Playwright 一攔請求 Chromium 就關掉
        // HTTP 快取，重現不了 —— 自己開一個沒攔截的 context
        const context = await browser.newContext({ baseURL: process.env.E2E_BASE_URL });
        const page = await context.newPage();
        try {
            // 未登入時開過一次：快取裡留下 food-log 的 307
            await page.goto("/zh-TW/food-log");
            await expect(page).toHaveURL(/\/zh-TW\/login\?redirect=/);

            await loginMember(context);
            // 用站內連結進 food-log（client 端換頁，不會整頁重抓覆蓋那筆快取）
            await page.goto("/zh-TW/food-log/stats");
            await page.getByRole("main").getByRole("link", { name: "飲食紀錄" }).click();
            await expect(page).toHaveURL(/\/zh-TW\/food-log$/);

            await page.goto("data:text/html,<p>other site</p>");
            await page.goBack();
            await expect(page).toHaveURL(/\/zh-TW\/food-log$/);
            await expect(page.getByRole("button", { name: /牛肉麵|豆漿/ }).first()).toBeVisible();
        } finally {
            await context.close();
        }
    });
});

// WebSocket 的身分在開網站時決定：登入後若只是站內換頁，連線一直是未登入的，檔案直傳會被拒絕
test("登入後不必重新整理，檔案直傳就認得管理員", async ({ page }) => {
    await loginAdmin(page, "tester");
    await page.evaluate(() => document.querySelector<HTMLElement>('a[href="/admin/transfer"]')!.click());
    await expect(page.getByText("目前沒有其他裝置")).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page.getByText("目前不是以管理員身分連線")).toHaveCount(0);
});
