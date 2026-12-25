import { expect, test } from "./fixtures";
import type { BrowserContext, Page } from "@playwright/test";

const URL = "/zh-TW/games/avalon";
const btn = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const offline = (page: Page) => page.getByText("斷線了，對局先等一下");

/** 模擬手機鎖屏：把這一頁的 WebSocket 全部關掉 */
const drop = (page: Page) => page.evaluate(() => (window as unknown as { sockets: WebSocket[] }).sockets.forEach((s) => s.close()));

test("阿瓦隆：斷線、重新整理、切走再回來都接得回原座位；主動離開才結束整局", async ({ browser }) => {
    const contexts: BrowserContext[] = [];
    const pages: Page[] = [];
    const open = async (context: BrowserContext) => {
        const page = await context.newPage();
        await page.goto(URL);
        return page;
    };
    for (let i = 0; i < 5; i++) {
        const context = await browser.newContext({ locale: "zh-TW" });
        await context.addInitScript(() => {
            const w = window as unknown as { sockets: WebSocket[] };
            w.sockets = [];
            const Native = WebSocket;
            window.WebSocket = class extends Native {
                constructor(url: string | URL) { super(url); w.sockets.push(this); }
            };
        });
        contexts.push(context);
        pages.push(await open(context));
        await pages[i].getByLabel("暱稱").fill(`P${i + 1}`);
        if (i === 0) {
            await pages[i].getByLabel("房名").fill("重連測試");
            await btn(pages[i], "建立房間").click();
        } else {
            await pages[i].locator("li", { hasText: "重連測試" }).getByRole("button").click();
        }
        await expect(btn(pages[i], "離開")).toBeVisible();
    }
    const [host, b, c] = pages;

    // 等待房：房主重新整理，房間還在、他還是房主
    await host.reload();
    await btn(host, "開始遊戲").click();
    for (const page of pages) {
        await btn(page, "點擊翻開").click();
        await btn(page, "我記住了").click();
    }
    const role = async (page: Page) => {
        const card = btn(page, "按住查看身分");
        await card.dispatchEvent("pointerdown");
        const text = await card.innerText();
        await card.dispatchEvent("pointerup");
        return text;
    };

    // 重新整理：同一個角色，不必再翻一次牌
    const before = await role(b);
    await b.reload();
    await expect(btn(b, "按住查看身分")).toBeVisible();
    await expect(btn(b, "點擊翻開")).toHaveCount(0);
    expect(await role(b)).toBe(before);

    // 投過票才斷線：回來仍是「已投票」，不會要他再投
    let leader = 0;
    for (const [i, page] of pages.entries()) if (await btn(page, /提名隊伍/).count()) leader = i;
    for (let i = 0; i < 2; i++) await pages[leader].locator("button.group").nth(i).click();
    await btn(pages[leader], /提名隊伍/).click();
    await btn(b, "贊成").click();
    await drop(b);
    await expect(b.getByText("正在接回")).toBeVisible();
    await expect(b.getByText("正在接回")).toHaveCount(0);
    await expect(b.getByText("已投票，等待其他人")).toBeVisible();
    await expect(b.getByRole("alert")).toHaveCount(0);

    // 點到別的連結：其他人看到誰斷線、對局不中止；回來接著玩
    await c.evaluate(() => document.querySelector<HTMLElement>('header a[href="/zh-TW/about"]')!.click());
    await expect(offline(host)).toContainText("P3");
    await c.goBack();
    await expect(btn(c, "贊成")).toBeVisible();
    await expect(offline(host)).toHaveCount(0);

    // 關掉分頁再重開：大廳有「回到剛才的房間」
    await c.close();
    await expect(offline(host)).toBeVisible();
    const again = await open(contexts[2]);
    await btn(again, "回到剛才的房間").click();
    await expect(btn(again, "贊成")).toBeVisible();
    await expect(offline(host)).toHaveCount(0);

    // 主動離開要按兩次，按了整局結束，憑證也失效
    await btn(again, "離開").click();
    await btn(again, "再按一次，結束整局").click();
    await expect(host.getByText("有人離開或斷線太久，對局結束")).toBeVisible();
    await host.reload();
    await expect(btn(host, "建立房間")).toBeVisible();
    await expect(btn(host, "回到剛才的房間")).toHaveCount(0);

    for (const context of contexts) await context.close();
});
