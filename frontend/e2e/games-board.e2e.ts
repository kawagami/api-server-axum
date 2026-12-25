import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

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
