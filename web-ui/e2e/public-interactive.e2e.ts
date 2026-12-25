import { BLOG_A, expect, test } from "./fixtures";

// 前台打後端的互動：N 人房走 WebSocket 協定（protocol/games-wire.md）。排班已改純前端，見 public-roster.e2e.ts
for (const { game, lobby, needPlayers } of [
    { game: "avalon", lobby: "阿瓦隆大廳", needPlayers: "需 7–10 人" },
    { game: "farm", lobby: "農場大廳", needPlayers: "需 2–4 人" },
]) {
    test(`${game}：建房進等待房、人數不足不能開局、離開回大廳`, async ({ page }) => {
        const create = page.getByRole("button", { name: "建立房間" });
        await page.goto(`/zh-TW/games/${game}`);
        await expect(page.getByRole("heading", { name: lobby })).toBeVisible();
        await page.getByLabel("暱稱").fill("測試員");
        // 阿瓦隆的特殊角色會改變人數門檻：門檻由後端算好放在 room_update
        if (game === "avalon") await page.getByLabel(/莫德雷/).check();
        await create.click();

        const leave = page.getByRole("button", { name: "離開" });
        await expect(leave).toBeVisible();
        const start = page.getByRole("button", { name: needPlayers });
        await expect(start).toBeDisabled();
        await expect(page.locator("main li", { hasText: "測試員" })).toBeVisible();
        if (game === "avalon") await expect(page.getByText("莫德雷", { exact: true })).toBeVisible();

        if (game === "avalon") {
            await page.getByLabel("輸入訊息").fill("上一房的話");
            await page.getByRole("button", { name: "送出訊息" }).click();
            await expect(page.getByText("上一房的話")).toBeVisible();
        }

        await leave.click();
        await expect(create).toBeVisible();

        // 換一間房，不能還看得到上一房的聊天
        if (game === "avalon") {
            await create.click();
            await expect(page.getByText("還沒有訊息")).toBeVisible();
            await leave.click();
            await expect(create).toBeVisible();
        }
    });
}

// 全站開了平滑捲動，換頁沒避開的話，新頁會先出現在舊位置再滑到頂
test("換頁瞬間到頂；上一頁、下一頁回到各自離開時的位置", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 300 });
    await page.goto("/zh-TW/tools");
    await page.waitForTimeout(500);
    const y = () => page.evaluate(() => Math.round(window.scrollY));
    const scroll = async (top: number) => {
        await page.evaluate((top) => window.scrollTo({ top, behavior: "instant" }), top);
        await page.waitForTimeout(300); // 停下來才會記
        return y();
    };
    /** 換到新頁的那一刻起，每一格的捲動位置（舊頁還在畫面上的不算） */
    const watch = (path: string) => page.evaluate((path) => {
        const seen: number[] = [];
        (window as unknown as { seen: number[] }).seen = seen;
        const before = document.querySelector("h1")?.textContent;
        const tick = () => {
            if (location.pathname === path && document.querySelector("h1")?.textContent !== before) seen.push(Math.round(scrollY));
            if (seen.length < 15) requestAnimationFrame(tick);
        };
        tick();
    }, path);
    const seen = async () => {
        await page.waitForFunction(() => (window as unknown as { seen: number[] }).seen.length === 15);
        return page.evaluate(() => [...new Set((window as unknown as { seen: number[] }).seen)]);
    };

    const tools = await scroll(200);
    expect(tools).toBeGreaterThan(100);
    await watch("/zh-TW/about");
    await page.evaluate(() => document.querySelector<HTMLElement>('header a[href="/zh-TW/about"]')!.click());
    expect(await seen()).toEqual([0]);

    const about = await scroll(150);
    await watch("/zh-TW/tools");
    await page.goBack();
    expect(await seen()).toEqual([tools]);
    await watch("/zh-TW/about");
    await page.goForward();
    expect(await seen()).toEqual([about]);

    await page.reload();
    await expect.poll(y).toBe(about);
});

test("滑鼠停在文章連結上就先抓，點下去不再抓一次；只是經過不抓", async ({ page }) => {
    const path = `/zh-TW/blogs/${BLOG_A}`;
    let fetched = 0;
    page.on("request", (r) => { if (new URL(r.url()).pathname === path) fetched++; });
    await page.goto("/zh-TW/blogs");
    await page.waitForTimeout(500);
    const link = page.locator(`a[href="${path}"]`).first();
    const box = (await link.boundingBox())!;

    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(200);
    expect(fetched).toBe(0);

    await link.hover();
    await expect.poll(() => fetched).toBe(1);
    await link.click();
    await expect(page.getByRole("heading", { level: 1, name: "測試文章" })).toBeVisible();
    expect(fetched).toBe(1);
});

test("更新紀錄先列 10 筆，按了才展開其餘", async ({ page }) => {
    const entries = Array.from({ length: 12 }, (_, i) => ({
        sha: `sha${i}`, url: `https://example.com/${i}`, date: "2026-12-01T00:00:00Z", type: "fix", subject: `第 ${i} 筆`, breaking: false,
    }));
    await page.route("**/api/changelog", (route) => route.fulfill({ json: entries }));
    await page.goto("/zh-TW/changelog");
    const items = page.locator("main li");
    await expect(items).toHaveCount(10);
    await page.getByRole("button", { name: "顯示其餘 2 筆" }).click();
    await expect(items).toHaveCount(12);
    await expect(page.getByRole("link", { name: "sha10" })).toBeFocused();
});

// 列表的搜尋列是先清空再換成元件，捲得太早會被瀏覽器多補一個搜尋列的高度
test("從文章按上一頁，文章列表停在原來的位置", async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 200 });
    await page.goto("/zh-TW/blogs");
    await page.waitForTimeout(500);
    const y = () => page.evaluate(() => Math.round(window.scrollY));
    await page.evaluate(() => window.scrollTo({ top: 120, behavior: "instant" }));
    await page.waitForTimeout(300);
    expect(await y()).toBe(120);
    await page.locator(`a[href="/zh-TW/blogs/${BLOG_A}"]`).first().evaluate((a: HTMLElement) => a.click());
    await expect(page.getByRole("heading", { level: 1, name: "測試文章" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("searchbox")).toBeVisible();
    await page.waitForTimeout(500);
    expect(await y()).toBe(120);
});

// 網路慢時會先看到伺服器送來的 HTML，React 接手後版面不能跳
for (const { path, probe } of [
    { path: "/zh-TW", probe: "section[data-count] > a" },
    { path: "/zh-TW/vocab", probe: "main .grid button" },
]) {
    test(`${path}：程式載入前後，版面位置一樣，也不會再淡入一次`, async ({ page }) => {
        let load!: () => void;
        const gate = new Promise<void>((resolve) => (load = resolve));
        await page.route("**/assets/*.js", async (route) => {
            await gate;
            await route.fallback();
        });
        const boxes = () => page.locator(probe).evaluateAll((els) => els.map((e) => {
            const r = e.getBoundingClientRect();
            return [e.textContent, r.x, r.y, r.width].join();
        }));
        await page.goto(path, { waitUntil: "commit" });
        await expect(page.locator(probe).first()).toBeVisible();
        await page.waitForTimeout(500); // 樣式表到齊
        const before = await boxes();
        // 預先產生的節點被 React 整塊換掉，標記消失就是接手了
        await page.locator(probe).first().evaluate((e) => e.setAttribute("data-static", ""));
        const fades = (ms: number) => page.evaluate((ms) => new Promise<boolean>((done) => {
            const until = performance.now() + ms;
            const tick = () => {
                if (document.getAnimations().some((a) => (a as CSSAnimation).animationName === "fadeIn")) done(true);
                else if (performance.now() > until) done(false);
                else requestAnimationFrame(tick);
            };
            tick();
        }), ms);
        const faded = fades(2000);
        load();
        await expect(page.locator("[data-static]")).toHaveCount(0);
        expect(await faded, "剛打開的頁面不淡入").toBe(false);
        expect(await boxes()).toEqual(before);

        const moving = fades(3000);
        await page.evaluate(() => document.querySelector<HTMLElement>('header a[href="/zh-TW/about"]')!.click());
        expect(await moving, "站內換頁照樣淡入").toBe(true);
    });
}
