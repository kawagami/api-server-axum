import { execFileSync } from "node:child_process";
import { dropSockets as drop, expect, test, trackSockets } from "./fixtures";
import type { Browser, BrowserContext, Page } from "@playwright/test";

const URL = "/zh-TW/games/avalon";
const btn = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
/** 座位按鈕的朗讀文字也含「贊成／否決」（上一輪投票結果），第二輪以後要完全比對 */
const approve = (page: Page) => page.getByRole("button", { name: "贊成", exact: true });
const veto = (page: Page) => page.getByRole("button", { name: "否決", exact: true });
const offline = (page: Page) => page.getByText("斷線了，對局先等一下");

/** 開一間 5 人房，全員都在等待房裡 */
async function openRoom(browser: Browser, title: string) {
    const name = `${title}${test.info().repeatEachIndex}`; // --repeat-each 時上一輪的房間還留著，房名要不同
    const contexts: BrowserContext[] = [];
    const pages: Page[] = [];
    const open = async (context: BrowserContext) => {
        const page = await context.newPage();
        await page.goto(URL);
        return page;
    };
    for (let i = 0; i < 5; i++) {
        const context = await browser.newContext({ locale: "zh-TW" });
        await trackSockets(context);
        contexts.push(context);
        pages.push(await open(context));
        await pages[i].getByLabel("暱稱").fill(`P${i + 1}`);
        if (i === 0) {
            await pages[i].getByLabel("房名").fill(name);
            await btn(pages[i], "建立房間").click();
        } else {
            await pages[i].locator("li", { hasText: name }).getByRole("button").click();
        }
        await expect(btn(pages[i], "離開")).toBeVisible();
    }
    return { contexts, pages, open };
}

/** 房主開局，每個人翻牌記住身分 */
async function start(pages: Page[]) {
    await btn(pages[0], "開始遊戲").click();
    for (const page of pages) {
        await btn(page, "點擊翻開").click();
        await btn(page, "我記住了").click();
    }
}

async function leaderOf(pages: Page[]) {
    for (const page of pages) if (await btn(page, /提名隊伍/).count()) return page;
    throw new Error("找不到隊長");
}

test("阿瓦隆：斷線、重新整理、切走再回來都接得回原座位；主動離開才結束整局", async ({ browser }) => {
    const { contexts, pages, open } = await openRoom(browser, "重連測試");
    const [host, b, c] = pages;

    // 等待房：房主重新整理，房間還在、他還是房主
    await host.reload();
    await start(pages);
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
    const leader = await leaderOf(pages);
    for (let i = 0; i < 2; i++) await leader.locator("button.group").nth(i).click();
    await btn(leader, /提名隊伍/).click();
    await btn(b, "贊成").click();
    await drop(b);
    await expect(b.getByText("正在接回")).toBeVisible();
    await expect(b.getByText("正在接回")).toHaveCount(0);
    await expect(b.getByText("已投票，等待其他人")).toBeVisible();
    await expect(b.getByRole("alert")).toHaveCount(0);

    // 點到別的連結：其他人看到誰斷線、對局不中止；回來接著玩
    await c.evaluate(() => document.querySelector<HTMLElement>('header a[href="/zh-TW/about"]')!.click());
    await expect(offline(host)).toContainText("P3");
    // 背景粒子只在阿瓦隆關掉，離開就恢復
    await expect(c.locator(".theme-background")).toBeVisible();
    await c.goBack();
    await expect(c.locator(".theme-background")).toBeHidden();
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

test("阿瓦隆：斷線期間不能動作；斷線瞬間按下的投票不會害座位弄丟，回來能繼續投", async ({ browser }) => {
    const { contexts, pages } = await openRoom(browser, "斷線投票測試");
    const [host, b] = pages;
    await start(pages);
    const leader = await leaderOf(pages);
    for (let i = 0; i < 2; i++) await leader.locator("button.group").nth(i).click();
    await btn(leader, /提名隊伍/).click();
    await expect(btn(b, "贊成")).toBeEnabled();

    // 斷線、畫面還沒反應過來就按下投票：這一票會在重連後比接回座位先送到，被後端拒絕
    await b.evaluate(() => {
        const w = window as unknown as { sockets: WebSocket[]; cut?: boolean };
        w.cut = true; // 先不讓它連回來
        w.sockets.forEach((s) => s.close());
        [...document.querySelectorAll("button")].find((el) => el.textContent?.trim() === "贊成")!.click();
    });
    await expect(b.getByText("正在接回")).toBeVisible();
    await expect(btn(b, "送出訊息")).toBeDisabled();
    await expect(offline(host)).toContainText("P2");
    // 另一個人單純斷線：投票鈕停用
    await host.evaluate(() => {
        const w = window as unknown as { sockets: WebSocket[]; cut?: boolean };
        w.cut = true;
        w.sockets.forEach((s) => s.close());
    });
    await expect(btn(host, "贊成")).toBeDisabled();
    await expect(veto(host)).toBeDisabled();

    for (const page of [b, host]) {
        await page.evaluate(() => {
            (window as unknown as { cut?: boolean }).cut = false;
            window.dispatchEvent(new Event("online"));
        });
        await expect(page.getByText("正在接回")).toHaveCount(0);
        await expect(btn(page, "贊成")).toBeEnabled();
        await btn(page, "贊成").click();
        await expect(page.getByText("已投票，等待其他人")).toBeVisible();
    }
    // 憑證要是在第一次接回時被丟掉，畫面看不出來，下一次斷線才回不來
    await drop(b);
    await expect(offline(host)).toContainText("P2");
    await expect(offline(host)).toHaveCount(0);
    await expect(b.getByText("已投票，等待其他人")).toBeVisible();

    // 兩票都真的算數：其他人投完就進任務
    for (const page of pages.slice(2)) await btn(page, "贊成").click();
    await expect(host.getByText("隊伍通過")).toBeVisible();

    for (const context of contexts) await context.close();
});

test("阿瓦隆：打完留在原房間再來一局；斷線的人回來看得到結局；房主先走結局還在", async ({ browser }) => {
    const { contexts, pages } = await openRoom(browser, "再來一局測試");
    const [host, b, c, d, e] = pages;
    await b.getByLabel("輸入訊息").fill("上一局的話");
    await btn(b, "送出訊息").click();
    /** 連續否決 5 次，壞人直接獲勝：最快打完一局的方式 */
    const lose = async (last: (page: Page) => Promise<unknown> = async () => {}) => {
        for (let round = 0; round < 5; round++) {
            const leader = await leaderOf(pages);
            for (let i = 0; i < 2; i++) await leader.locator("button.group").nth(i).click();
            await btn(leader, /提名隊伍/).click();
            for (const page of [b, c, d, e, host]) {
                await veto(page).click();
                if (page !== host) await expect(page.getByText("已投票，等待其他人")).toBeVisible();
                if (round === 4) await last(page);
            }
            if (round < 4) await expect(host.getByText("隊伍被否決")).toBeVisible();
            await expect(veto(host)).toHaveCount(0);
        }
        await expect(host.getByText("連續五次否決")).toBeVisible();
    };

    await start(pages);
    // e 投完最後一票就離開頁面，結局是在他離線時出來的
    await lose(async (page) => { if (page === e) await e.goto("about:blank"); });
    await e.goto(URL);
    await expect(e.getByText("連續五次否決")).toBeVisible();

    // 房主先回等待房：名單標出還在看結果的人，聊天還在
    await btn(host, "再來一局").click();
    await expect(host.getByText("看結果中")).toHaveCount(4);
    await expect(host.getByText("上一局的話")).toBeVisible();
    for (const page of [b, c]) await btn(page, "再來一局").click();
    await expect(host.getByText("看結果中")).toHaveCount(2);

    // 不必等 d、e 按，開新局全員都進去
    await start(pages);
    await lose();

    // 房主先走：其他人的結局還在，只是不能再來一局
    await btn(host, "返回大廳").click();
    await expect(b.getByText("房主離開，房間已解散")).toBeVisible();
    await expect(b.getByText("連續五次否決")).toBeVisible();
    await expect(btn(b, "再來一局")).toHaveCount(0);
    await btn(b, "返回大廳").click();
    await expect(btn(b, "建立房間")).toBeVisible();
    await expect(btn(b, "回到剛才的房間")).toHaveCount(0);

    for (const context of contexts) await context.close();
});

test("阿瓦隆：邀請連結填暱稱就加入；自己點回原座位；房間沒了會說明", async ({ browser }) => {
    const context = async () => browser.newContext({ locale: "zh-TW", permissions: ["clipboard-read", "clipboard-write"] });
    const mine = await context();
    const host = await mine.newPage();
    await host.goto(URL);
    await host.getByLabel("暱稱").fill("房主");
    await btn(host, "建立房間").click();
    await btn(host, "邀請朋友").click();
    await expect(btn(host, "已複製邀請連結")).toBeVisible();
    const link = await host.evaluate(() => navigator.clipboard.readText());
    expect(link).toMatch(/\/zh-TW\/games\/avalon\?room=[0-9a-f]{10}$/);

    const theirs = await context();
    const friend = await theirs.newPage();
    await friend.goto(link);
    await expect(friend.getByText("朋友邀請你一起玩")).toBeVisible();
    expect(new globalThis.URL(friend.url()).search).toBe("");
    await friend.getByLabel("暱稱").fill("朋友");
    await btn(friend, "加入朋友的房間").click();
    await expect(host.locator("main li")).toHaveText(["房主", "朋友"]);

    // 房主在新分頁點自己的連結：回到原座位，不會變成第三個人
    const again = await mine.newPage();
    await again.goto(link);
    await expect(btn(again, "離開")).toBeVisible();
    await expect(again.locator("main li")).toHaveText(["房主", "朋友"]);
    await expect(host.getByText("已在另一個分頁接著玩")).toBeVisible();

    // 房間解散後的舊連結
    await btn(again, "離開").click();
    await expect(friend.getByText("房主離開，房間已解散")).toBeVisible();
    await friend.goto(link);
    await btn(friend, "加入朋友的房間").click();
    await expect(friend.getByText("房間不存在")).toBeVisible();
    await expect(btn(friend, "加入朋友的房間")).toHaveCount(0);

    await mine.close();
    await theirs.close();
});

test("阿瓦隆：刺殺演出全員都看得到、可以跳過，播完才出結局；重新整理不重播", async ({ browser }) => {
    test.setTimeout(120_000);
    const { contexts, pages } = await openRoom(browser, "刺殺測試");
    const [host, b] = pages;
    await start(pages);
    for (const size of [2, 3, 2]) {
        const leader = await leaderOf(pages);
        for (let i = 0; i < size; i++) await leader.locator("button.group").nth(i).click();
        await btn(leader, /提名隊伍/).click();
        for (const page of pages) await approve(page).click();
        await expect(host.locator(".avalon-march")).toHaveCount(size); // 隊員紋章到桌中央集合
        for (const page of pages.slice(0, size)) await btn(page, "成功").click();
        for (const page of pages) {
            await expect(page.getByRole("dialog")).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(page.getByRole("dialog")).toHaveCount(0);
        }
    }
    let assassin: Page | undefined;
    await expect.poll(async () => {
        for (const page of pages) if (await btn(page, "確認刺殺").count()) assassin = page;
        return !!assassin;
    }).toBe(true);
    const target = assassin === host ? 1 : 0;
    await assassin!.locator("button.group").nth(target).click();
    await btn(assassin!, "確認刺殺").click();

    const strike = (page: Page) => page.getByRole("dialog", { name: `刺客刺向 P${target + 1}` });
    const ending = (page: Page) => page.getByRole("dialog", { name: "阿瓦隆" });
    for (const page of pages) await expect(strike(page)).toBeVisible();
    await expect(ending(host)).toHaveCount(0);
    await btn(host, "跳過").click();
    await expect(ending(host).getByLabel("被刺殺")).toHaveCount(1);
    // 沒跳過的人自己播完
    await expect(ending(b)).toBeVisible();

    await b.reload();
    await expect(ending(b)).toBeVisible();
    await expect(strike(b)).toHaveCount(0);

    for (const context of contexts) await context.close();
});

test("阿瓦隆：下一位隊長提案得快，還在看任務揭曉的人照樣看完，失敗票數留在畫面上", async ({ browser }) => {
    const { contexts, pages } = await openRoom(browser, "揭曉測試");
    await start(pages);
    const propose = async (leader: Page) => {
        for (let i = 0; i < 2; i++) await leader.locator("button.group").nth(i).click();
        await btn(leader, /提名隊伍/).click();
    };
    await propose(await leaderOf(pages));
    for (const page of pages) await approve(page).click();
    for (const page of pages.slice(0, 2)) await btn(page, "成功").click();

    const reveal = (page: Page) => page.getByRole("dialog");
    for (const page of pages) await expect(reveal(page)).toBeVisible();
    await expect.poll(async () => (await Promise.all(pages.map((page) => btn(page, /提名隊伍/).count()))).includes(1)).toBe(true);
    const leader = await leaderOf(pages);
    const watcher = pages.find((page) => page !== leader)!;
    await leader.keyboard.press("Escape");
    // 第二輪要 3 人
    await leader.locator("button.group").nth(2).click();
    await propose(leader);

    await expect(approve(watcher)).toBeAttached();
    await expect(reveal(watcher), "還沒播完就不能關").toBeVisible();
    await expect(reveal(watcher)).toHaveCount(0, { timeout: 10_000 });
    await expect(watcher.getByText("第 1 輪任務成功（失敗票 0）")).toBeVisible();

    for (const context of contexts) await context.close();
});

test("阿瓦隆：分頁在背景時標題閃爍，這時換頁不會留下舊標題", async ({ browser }) => {
    const { contexts, pages } = await openRoom(browser, "標題測試");
    await start(pages);
    const leader = await leaderOf(pages);
    const original = await leader.title();
    await leader.evaluate(() => {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => leader.title(), { intervals: [100] }).not.toBe(original);
    await leader.evaluate(() => document.querySelector<HTMLElement>('header a[href="/zh-TW/about"]')!.click());
    await expect(leader).toHaveURL(/\/about$/);
    await leader.waitForTimeout(1500);
    expect(await leader.title()).toContain("關於");
    for (const context of contexts) await context.close();
});

/** 對後端送 SIGTERM（= 部署時 docker 做的事），等 run.sh 把它重開起來 */
async function restartBackend() {
    const port = process.env.E2E_BACKEND_PORT;
    const pid = () => execFileSync("ss", ["-ltnpH", `sport = :${port}`]).toString().match(/pid=(\d+)/)?.[1];
    const old = pid();
    if (!old) throw new Error("找不到後端程序");
    process.kill(Number(old), "SIGTERM");
    await expect.poll(() => { const now = pid(); return !!now && now !== old; }, { timeout: 30_000 }).toBe(true);
}

test("阿瓦隆：投票到一半後端重啟，全員自動接回原角色，投過的票還在、能繼續打", async ({ browser }) => {
    const { contexts, pages } = await openRoom(browser, "重啟測試");
    await start(pages);
    const role = async (page: Page) => {
        const card = btn(page, "按住查看身分");
        await card.dispatchEvent("pointerdown");
        const text = await card.innerText();
        await card.dispatchEvent("pointerup");
        return text;
    };
    const before = await Promise.all(pages.map(role));
    const leader = await leaderOf(pages);
    for (let i = 0; i < 2; i++) await leader.locator("button.group").nth(i).click();
    await btn(leader, /提名隊伍/).click();
    await approve(pages[0]).click();
    await approve(pages[1]).click();
    await expect(pages[1].getByText("已投票，等待其他人")).toBeVisible();

    const from = Date.now();
    await restartBackend();
    for (const page of pages) {
        await expect(page.getByText("正在接回")).toHaveCount(0, { timeout: 30_000 });
        await expect(offline(page)).toHaveCount(0, { timeout: 30_000 });
    }
    await expect(approve(pages[4])).toBeEnabled({ timeout: 30_000 });
    console.log(`重啟到全員接回：${Date.now() - from}ms`);

    expect(await Promise.all(pages.map(role))).toEqual(before);
    await expect(pages[0].getByText("已投票，等待其他人")).toBeVisible();
    for (const page of pages.slice(2)) await approve(page).click();
    // 五票到齊、進任務階段：被提名的兩個人可以出牌
    await expect(pages[0].getByText("已投票，等待其他人")).toHaveCount(0);
    for (const page of pages) await expect(approve(page)).toHaveCount(0);

    for (const context of contexts) await context.close();
});
