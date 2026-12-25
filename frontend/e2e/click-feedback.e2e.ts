import type { Page, Request } from "@playwright/test";
import { expect, holdRequests, isAction, isPageLoad, loginAdmin, loginMember, resetRateLimit, RUST, sql, test } from "./fixtures";

// 慢網路下「按了到底有沒有反應」：把請求扣住，斷言等待期間畫面看得出按了哪一顆、還在進行中。
// 這類問題本機與快網路都看不到，功能測試也全綠

/** 換頁 / router.refresh() 的請求（不含滑過連結的預抓） */
const isNavigation = (path: string) => (r: Request) =>
    isPageLoad(r, path) && !r.headers()["next-router-prefetch"];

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

    // 連預抓一起扣：預抓好的話骨架屏會立刻出現，進度條正常地不顯示；要測的是還沒預抓到的時候
    test("後台命令面板按 Enter", async ({ page }) => {
        const hold = () => holdRequests(page, (r) => isPageLoad(r, "/admin/vocab"));
        const early = RUST ? null : await hold();
        await loginAdmin(page, "tester");
        // 登入後網址先變、側欄的快捷鍵晚幾十 ms 才裝好，太早按會落空（實測過），所以按到打開為止
        await expect(async () => {
            await page.keyboard.press("Control+k");
            await expect(page.getByRole("combobox")).toBeVisible({ timeout: 500 });
        }).toPass();
        await page.getByRole("combobox").fill("單字");
        const nav = early ?? await hold();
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

// 這些清單等 JS 載完才抓資料；server 先畫出來的那一眼若是「沒有資料」，慢網路下會被當成真的沒有
test("後台清單：server 畫出來的第一眼是載入中，不是「沒有資料」", async ({ page }) => {
    await loginAdmin(page, "tester");
    for (const url of ["vocab", "messages", "blog-comments", "audit_logs", "gov_tenders", "logs", "blogs"]) {
        if (RUST) {
            // 後台由瀏覽器畫：把資料扣住，看畫面第一眼
            const data = await holdRequests(page, (r) => isAction(r) && !r.url().includes("/auth/me"));
            await page.goto(`/admin/${url}`);
            await data.reached;
            // 文章列表的骨架是灰條，沒有字
            if (url !== "blogs") await expect(page.locator("tbody").first(), url).toContainText("載入中");
            await expect(page.locator("main"), url).not.toContainText(/沒有/);
            data.release();
            continue;
        }
        const html = await (await page.request.get(`/admin/${url}`)).text();
        // loading.tsx 的骨架也有 tbody，串流來的真表格在後面：全部一起看
        const body = (html.match(/<tbody[\s\S]*?<\/tbody>/g) ?? []).join("");
        expect(body, url).toContain("載入中");
        expect(body, url).not.toMatch(/沒有/);
    }
});

test("文章編輯器：預覽延後更新，但停手後一定跟上", async ({ page }) => {
    await loginAdmin(page, "tester");
    await page.goto(`/admin/blogs/${crypto.randomUUID()}`);
    await page.getByLabel("Markdown 內容").pressSequentially("# 標題\n\n一段**粗體**內文");
    await expect(page.getByRole("heading", { name: "標題", level: 2 })).toBeVisible();
    await expect(page.locator("strong", { hasText: "粗體" })).toBeVisible();
});
