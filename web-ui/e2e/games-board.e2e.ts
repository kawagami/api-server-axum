import type { Page } from "@playwright/test";
import { dropSockets, expect, test, trackSockets } from "./fixtures";

// 盤面 svg 的盒子要與棋盤同比例且放得進盤位（_shared/BoardWood.tsx 的 boardStyle）：
// 比例跑掉時拖曳會落到別格，放不下時會蓋住自己的時鐘與認輸鈕

/** 開兩個分頁配對進同一局，回傳先手那一頁（先手的棋子在畫面下方） */
async function startMatch(first: Page, second: Page, game: string, firstPieceLabel: string) {
    for (const [i, page] of [first, second].entries()) {
        await page.goto(`/zh-TW/games/${game}`);
        await page.getByRole("button", { name: "快速配對" }).click();
        if (i === 0) await expect(page.getByRole("button", { name: "離開佇列" })).toBeVisible();
    }
    const board = (page: Page) => page.locator("svg[role=group]");
    await expect(board(first)).toBeVisible();
    await expect(board(second)).toBeVisible();
    const pieceY = async (page: Page) => (await page.getByRole("button", { name: firstPieceLabel, exact: true }).boundingBox())!.y;
    return (await pieceY(first)) > (await pieceY(second)) ? first : second;
}

test("象棋：視窗矮的時候，拖曳到邊線仍落在放開的那一格", async ({ page, context }) => {
    const other = await context.newPage();
    for (const p of [page, other]) await p.setViewportSize({ width: 1366, height: 600 });
    const mover = await startMatch(page, other, "chess", "2,3 炮");
    await expect(mover.getByText("輪到你了")).toBeVisible();

    await mover.getByRole("button", { name: "2,3 炮", exact: true }).hover();
    await mover.mouse.down();
    await mover.getByRole("button", { name: "1,3", exact: true }).hover();
    await mover.mouse.up();
    await expect(other.getByRole("button", { name: "1,3 炮", exact: true })).toBeAttached();
});

test("西洋棋：手機上棋盤不蓋住認輸鈕", async ({ page, context }) => {
    const other = await context.newPage();
    for (const p of [page, other]) await p.setViewportSize({ width: 375, height: 667 });
    const mover = await startMatch(page, other, "western-chess", "e1 ♔");

    await mover.getByRole("button", { name: "認輸" }).click();
    await mover.getByRole("button", { name: "再按一次認輸" }).click();
    const opponent = mover === page ? other : page; // 先後手是隨機的
    await expect(opponent.getByText("你贏了")).toBeVisible();
});

/** 可以扣住伺服器回覆的 WebSocket。進頁前呼叫；`release` 把扣住的補送出去 */
async function holdableSocket(page: Page) {
    let held: (() => void)[] | null = null;
    await page.routeWebSocket(/\/ws/, (ws) => {
        const server = ws.connectToServer();
        server.onMessage((message) => { if (held) held.push(() => ws.send(message)); else ws.send(message); });
    });
    return {
        hold: () => { held = []; },
        release: () => { const waiting = held ?? []; held = null; waiting.forEach((send) => send()); },
    };
}

/** 按下按鈕後、伺服器回覆前就點站內連結離開 */
async function clickAndLeave(page: Page, socket: Awaited<ReturnType<typeof holdableSocket>>, name: string) {
    socket.hold();
    await page.getByRole("button", { name }).click();
    await page.locator('header a[href="/zh-TW/about"]').first().evaluate((link: HTMLElement) => link.click());
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole("button", { name })).toHaveCount(0);
    socket.release();
}

test("按下快速配對馬上離開：不會留在佇列裡跟別人配對，回來也能再配", async ({ page, context }) => {
    const match = (p: Page) => p.getByRole("button", { name: "快速配對" });
    const socket = await holdableSocket(page);
    await page.goto("/zh-TW/games/gomoku");
    await expect(match(page)).toBeVisible();
    await clickAndLeave(page, socket, "快速配對");

    const other = await context.newPage();
    await other.goto("/zh-TW/games/gomoku");
    await match(other).click();
    await expect(other.getByRole("button", { name: "離開佇列" })).toBeVisible();

    await page.goBack();
    await match(page).click();
    await expect(page.locator("svg[role=group]")).toBeVisible();
    await expect(other.locator("svg[role=group]")).toBeVisible();
});

for (const { game, lobby } of [{ game: "avalon", lobby: "阿瓦隆大廳" }, { game: "farm", lobby: "農場大廳" }]) {
    test(`${game}：按下建立房間馬上離開，不會留下空房`, async ({ page, context }) => {
        const socket = await holdableSocket(page);
        await page.goto(`/zh-TW/games/${game}`);
        await page.getByLabel("房名").fill("幽靈房");
        await clickAndLeave(page, socket, "建立房間");

        const other = await context.newPage();
        await other.goto(`/zh-TW/games/${game}`);
        await expect(other.getByRole("heading", { name: lobby })).toBeVisible();
        await expect(other.getByText("幽靈房")).toHaveCount(0);
        // 同一條連線還能再開房
        await page.goBack();
        await page.getByRole("button", { name: "建立房間" }).click();
        await expect(page.getByRole("button", { name: "離開" })).toBeVisible();
    });
}

test("斷線：看結果時不會被清掉；對局中斷線回大廳會說明", async ({ page, context }) => {
    await trackSockets(context);
    const other = await context.newPage();
    const mover = await startMatch(page, other, "western-chess", "e1 ♔");
    const back = mover.getByRole("button", { name: "回大廳" });
    await mover.getByRole("button", { name: "認輸" }).click();
    await mover.getByRole("button", { name: "再按一次認輸" }).click();
    await expect(mover.getByText("你輸了")).toBeVisible();

    await dropSockets(mover);
    await mover.waitForTimeout(3000); // 自動重連
    await expect(mover.getByText("你輸了")).toBeVisible();
    await back.click();
    await expect(mover.getByRole("button", { name: "快速配對" })).toBeVisible();

    const next = await startMatch(page, other, "western-chess", "e1 ♔");
    await dropSockets(next);
    await expect(next.getByText("連線中斷，這局無法接續，算你落敗")).toBeVisible({ timeout: 10_000 });
    await expect(next.getByRole("button", { name: "快速配對" })).toBeVisible();
});

test("西洋棋：兩手同時送達，盤面照樣正確；靜音設定進對局就是對的", async ({ page, context }) => {
    await context.addInitScript(() => localStorage.setItem("sound_muted", "1"));
    const other = await context.newPage();
    const sockets = new Map([[page, await holdableSocket(page)], [other, await holdableSocket(other)]]);
    const white = await startMatch(page, other, "western-chess", "e1 ♔");
    const black = white === page ? other : page;
    await expect(white.getByRole("button", { name: "開啟音效" })).toBeVisible();

    const square = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
    const move = async (p: Page, from: string, to: string) => {
        await square(p, from).click();
        await square(p, to).click();
    };
    sockets.get(white)!.hold();
    await move(white, "e2 ♙", "e4");
    await expect(square(black, "e4 ♙")).toBeAttached();
    await move(black, "e7 ♟", "e5");
    await expect(square(black, "e5 ♟")).toBeAttached();
    sockets.get(white)!.release();
    await expect(square(white, "e5 ♟")).toBeAttached();
    await expect(square(white, "e4 ♙")).toBeAttached();
});

for (const [game, start, faq] of [
    ["avalon", "填暱稱（可不填），按「建立房間」。", "不到 5 人能玩嗎？"],
    ["banqi", "找人對戰：按「快速配對」，湊滿兩人自動開局。", "可以跟電腦下嗎？"],
]) {
    test(`${game}：還沒連線的 HTML 就有玩法說明（搜尋引擎看得到）`, async ({ request }) => {
        const html = await (await request.get(`/zh-TW/games/${game}`)).text();
        const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
        expect(main).toContain(start);
        expect(main).toContain(faq);
    });
}
