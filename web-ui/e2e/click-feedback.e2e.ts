import type { Page, Request } from "@playwright/test";
import { expect, holdRequests, isAction, isPageLoad, loginAdmin, loginMember, resetRateLimit, sql, test } from "./fixtures";

// 慢網路下「按了到底有沒有反應」：把請求扣住，斷言等待期間畫面看得出按了哪一顆、還在進行中。
// 這類問題本機與快網路都看不到，功能測試也全綠

/** 換頁或重抓的請求 */
const isNavigation = (path: string) => (r: Request) => isPageLoad(r, path);

/** 頂部進度條 */
const progressBar = (page: Page) => page.locator("div.fixed.top-0.h-0\\.5");

async function expectBarWhile(page: Page, held: { reached: Promise<void>; release: () => void }) {
    await held.reached;
    await expect(progressBar(page)).toHaveClass(/opacity-100/);
    await page.waitForTimeout(500); // 要撐著，不是閃一下
    await expect(progressBar(page)).toHaveClass(/opacity-100/);
    held.release();
    await expect(progressBar(page)).toHaveCount(0);
}

test.describe("按鈕換頁也有頂部進度條", () => {
    test("切換語言；點目前的語言不發請求", async ({ page }) => {
        await page.goto("/zh-TW/about", { waitUntil: "networkidle" });
        const same = await holdRequests(page, isNavigation("/zh-TW/about"));
        let refetched = false;
        void same.reached.then(() => (refetched = true));
        await page.getByRole("button", { name: "繁中" }).first().click();
        await page.waitForTimeout(400);
        expect(refetched).toBe(false);
        await expect(progressBar(page)).toHaveCount(0);
        same.release();

        const nav = await holdRequests(page, isNavigation("/en/about"));
        await page.getByRole("button", { name: "EN", exact: true }).first().click();
        await expectBarWhile(page, nav);
        await expect(page).toHaveURL(/\/en\/about$/);
    });

    test("部落格搜尋與清除", async ({ page }) => {
        await page.goto("/zh-TW/blogs");
        const nav = await holdRequests(page, (r) => isNavigation("/zh-TW/blogs")(r) && r.url().includes("zzz"));
        const search = page.getByRole("main").locator('input[type="text"], input[type="search"]').first();
        await search.fill("zzz");
        await search.press("Enter");
        await expectBarWhile(page, nav);
        await expect(page).toHaveURL(/zzz/);
    });

    test("後台命令面板按 Enter", async ({ page }) => {
        await loginAdmin(page, "tester");
        // 登入後網址先變、側欄的快捷鍵晚幾十 ms 才裝好，太早按會落空（實測過），所以按到打開為止
        await expect(async () => {
            await page.keyboard.press("Control+k");
            await expect(page.getByRole("combobox")).toBeVisible({ timeout: 500 });
        }).toPass();
        await page.getByRole("combobox").fill("單字");
        const nav = await holdRequests(page, (r) => isPageLoad(r, "/admin/vocab"));
        await page.keyboard.press("Enter");
        await expect(page.getByRole("dialog")).toBeHidden();
        await expectBarWhile(page, nav);
        await expect(page).toHaveURL(/\/admin\/vocab/);
    });
});

test("刪除管理員：確認框撐到清單更新完才收", async ({ page }) => {
    sql("insert into users (name, password, created_at, updated_at) values ('click-feedback', 'x', now(), now())");
    await loginAdmin(page, "tester");
    await page.goto("/admin/users");
    const remove = page.getByRole("button", { name: "刪除管理員 click-feedback" });
    await remove.click();
    const refresh = await holdRequests(page, isNavigation("/admin/users"));
    const confirm = page.getByRole("dialog").getByRole("button", { name: /^刪除/ });
    await confirm.click();
    await refresh.reached;
    await page.waitForTimeout(300);
    await expect(confirm).toHaveAttribute("aria-busy", "true");
    refresh.release();
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(remove).toHaveCount(0);
});

test("飲食統計換區間：按下立刻亮新的區間、數字淡化，沒送達退回原本的", async ({ page, context, actions }) => {
    await loginMember(context);
    await page.goto("/zh-TW/food-log/stats");
    const d90 = page.getByRole("button", { name: "近 90 天" });
    const d30 = page.getByRole("button", { name: "近 30 天" });
    await expect(d30).toHaveAttribute("aria-pressed", "true");

    actions.drop();
    await d90.click();
    await expect(page.getByRole("status").or(page.getByRole("alert")).filter({ hasText: /失敗/ }).first()).toBeVisible();
    await expect(d30).toHaveAttribute("aria-pressed", "true");
    actions.restore();

    const action = await holdRequests(page, isAction);
    await d90.click();
    await action.reached;
    await expect(d90).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('main div[aria-busy="true"]')).toBeVisible();
    action.release();
    await expect(page.locator('main div[aria-busy="true"]')).toHaveCount(0);
    await expect(d90).toHaveAttribute("aria-pressed", "true");
});

test("單字闖關：開始、作答、結束，等伺服器時只有按下的那一顆是進行中", async ({ page }) => {
    resetRateLimit("*");
    await page.goto("/zh-TW/vocab", { waitUntil: "networkidle" }); // 載入時的讀取不能算進下面扣住的請求
    const busy = page.locator('main button[aria-busy="true"]');

    const start = await holdRequests(page, isAction);
    await page.getByRole("button", { name: /^生存/ }).click();
    await start.reached;
    await expect(busy).toHaveCount(1);
    await expect(busy).toContainText("生存");
    start.release();

    // 第一題是選擇題；用鍵盤作答，跟點選走同一條
    const options = page.locator("main button:has(kbd)");
    await expect(options).toHaveCount(4);
    await expect(busy).toHaveCount(0);
    const answer = await holdRequests(page, isAction);
    await page.keyboard.press("2");
    await answer.reached;
    await expect(busy).toHaveCount(1);
    await expect(options.nth(1)).toHaveAttribute("aria-busy", "true");
    answer.release();
    await expect(busy).toHaveCount(0);

    const quit = page.getByRole("button", { name: /^(結束|再按一次結束)$/ });
    await page.waitForTimeout(3000); // 等回饋結束、進到下一題
    await quit.click();
    const finish = await holdRequests(page, isAction);
    await quit.click();
    await finish.reached;
    await expect(quit).toHaveAttribute("aria-busy", "true");
    await expect(quit).toBeDisabled();
    finish.release();
    await expect(quit).toBeHidden();
});

// 資料到之前的那一眼若是「沒有資料」，慢網路下會被當成真的沒有
test("後台清單：第一眼是載入中，不是「沒有資料」", async ({ page }) => {
    await loginAdmin(page, "tester");
    for (const url of ["vocab", "messages", "blog-comments", "audit_logs", "gov_tenders", "logs", "blogs"]) {
        // 後台由瀏覽器畫：把資料扣住，看畫面第一眼
        const data = await holdRequests(page, (r) => isAction(r) && !r.url().includes("/auth/me"));
        await page.goto(`/admin/${url}`);
        await data.reached;
        // 文章列表的骨架是灰條，沒有字
        if (url !== "blogs") await expect(page.locator("tbody").first(), url).toContainText("載入中");
        await expect(page.locator("main"), url).not.toContainText(/沒有/);
        data.release();
    }
});

test("文章編輯器：預覽延後更新，但停手後一定跟上", async ({ page }) => {
    await loginAdmin(page, "tester");
    await page.goto(`/admin/blogs/${crypto.randomUUID()}?new=1`);
    await page.getByLabel("Markdown 內容").pressSequentially("# 標題\n\n一段**粗體**內文");
    await expect(page.getByRole("heading", { name: "標題", level: 2 })).toBeVisible();
    await expect(page.locator("strong", { hasText: "粗體" })).toBeVisible();
});

test("儲存完的重抓不會取消進行中的換頁；換頁途中點目前這一頁就留下", async ({ page }) => {
    await loginAdmin(page, "tester");
    await page.goto("/admin/settings", { waitUntil: "networkidle" });
    // 側欄的群組可能收合著，用滑鼠點不到
    const follow = (href: string) => page.locator(`a[href="${href}"]`).first().evaluate((a: HTMLElement) => a.click());
    const theme = (name: string) => page.getByRole("button", { name, exact: true });
    const before = (await page.locator('main button[aria-pressed="true"]').first().textContent())!.trim();
    const next = before === "海洋" ? "森林" : "海洋";

    const save = await holdRequests(page, (r) => r.method() === "PATCH");
    await theme(next).click();
    await save.reached;
    const nav = await holdRequests(page, isNavigation("/admin/vocab"));
    await follow("/admin/vocab");
    await nav.reached;
    save.release();
    await expect(theme(next)).toBeEnabled(); // 存好了，這時會叫重抓
    nav.release();
    await expect(page).toHaveURL(/\/admin\/vocab/);
    await expect(page.locator("table button", { hasText: /^(下架|上架)$/ }).first()).toBeVisible();

    await page.goto("/admin/settings", { waitUntil: "networkidle" });
    await theme(before).click();
    await expect(theme(before)).toHaveAttribute("aria-pressed", "true");
    await expect(theme(before)).toBeEnabled();
    const stay = await holdRequests(page, isNavigation("/admin/vocab"));
    await follow("/admin/vocab");
    await stay.reached;
    await follow("/admin/settings");
    stay.release();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(/\/admin\/settings/);
    await expect(theme(before)).toBeVisible();
});
