/**
 * 「線上阿瓦隆玩法介紹」的截圖（docs/blog-drafts/published/avalon-guide*.md 引用）。
 * 阿瓦隆 UI 改了就重拍：`pnpm shots avalon-guide`。
 * 7 人局、開莫德雷，實際打完一整局：第 2 次任務失敗，其餘成功，最後刺客猜中梅林。
 * 角色與第一位隊長是隨機的，每次拍到的座位不同，文章裡不要寫死誰是什麼角色。
 */
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { newShotPage, outDir, settle, shotBetween, shotOf } from "./helpers";

const NAME = "avalon-guide";
/** 最後一位用手機畫面 */
const PHONE = 6;

const L = {
    "zh-TW": {
        room: "週末阿瓦隆", names: ["小明", "阿華", "美玲", "志強", "小芳", "大偉", "雅婷"],
        chat: ["第一輪先隨便組，看投票再說", "剛剛誰投否決？說一下理由", "我否決是因為我不在隊伍裡啊", "這理由很壞人"],
    },
    en: {
        room: "Weekend Avalon", names: ["Alice", "Ben", "Chloe", "David", "Emma", "Frank", "Grace"],
        chat: ["Any team is fine for round one", "Who voted no? Tell us why", "I said no because I'm not on it", "That's what Evil would say"],
    },
    ja: {
        room: "週末アヴァロン", names: ["佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺", "山本"],
        chat: ["最初は適当に組んで、投票を見よう", "否決した人、理由を教えて", "自分が入ってないから否決した", "それ、悪の言い分だよね"],
    },
} as const;

type Messages = Record<string, string>;
const EVIL = ["assassin", "morgana", "mordred", "minion", "oberon"];

const btn = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
/** 座位鈕的朗讀文字會接「隊長／隊員／贊成」，用開頭比對；自己那格也是名字開頭 */
const seat = (page: Page, name: string) => page.locator(`button.group[aria-label^="${name}"]`);

for (const locale of Object.keys(L) as (keyof typeof L)[]) {
    test(`${NAME} ${locale}`, async ({ browser }) => {
        const l = L[locale];
        const t = (JSON.parse(fs.readFileSync(path.resolve(__dirname, `../../messages/${locale}.json`), "utf8")) as { Avalon: Messages }).Avalon;
        const out = outDir(NAME, locale);
        const pages: Page[] = [];
        const scene = (page: Page) => page.locator("main div.dark").first();

        const say = async (i: number, text: string) => {
            await pages[i].getByPlaceholder(t.chatPlaceholder).fill(text);
            await btn(pages[i], t.chatSend).click();
            await expect(pages[0].getByText(text)).toBeVisible();
        };

        // 一個 IP 最多 12 條 WS：同語系 7 人可以一起開頁，三個語系不能同時跑
        pages.push(...await Promise.all(l.names.map(async (_, i) => {
            const page = await newShotPage(browser, i === PHONE ? { width: 390, height: 844, mobile: true } : {});
            await page.goto(`/${locale}/games/avalon`);
            return page;
        })));
        for (const [i, name] of l.names.entries()) {
            const page = pages[i];
            await page.getByLabel(t.nickname).fill(name);
            if (i > 0) {
                await page.locator("li", { hasText: l.room }).getByRole("button").click();
            } else {
                await page.getByPlaceholder(t.roomNamePlaceholder).fill(l.room);
                await page.getByRole("checkbox").first().check();
                await shotBetween(page, {
                    frame: scene(page).locator("div.max-w-lg").first(), top: page.getByRole("heading", { name: t.lobbyTitle }),
                    bottom: btn(page, t.createRoom), path: `${out}/01-create.png`,
                });
                await btn(page, t.createRoom).click();
            }
            await expect(btn(page, t.leave)).toBeVisible();
        }
        const host = pages[0];
        await say(0, l.chat[0]);
        await expect(btn(host, t.startGame)).toBeEnabled();
        await shotBetween(host, {
            frame: scene(host).locator("div.max-w-lg").first(), top: host.getByRole("heading", { name: l.room }),
            bottom: btn(host, t.startGame), path: `${out}/02-room.png`, padBottom: 10,
        });

        // 開局：翻牌、記下每個人的角色
        await btn(host, t.startGame).click();
        const roles: string[] = [];
        for (const page of pages) {
            await btn(page, t.tapToReveal).click();
            const dialog = page.getByRole("dialog");
            await expect(btn(page, t.gotIt)).toBeEnabled();
            const label = await dialog.locator("button[aria-label]").first().getAttribute("aria-label");
            const role = Object.keys(t).find(k => k.startsWith("role_") && t[k] === label)!.slice(5);
            roles.push(role);
            if (role === "merlin") {
                await page.waitForTimeout(800); // 翻牌動畫
                await shotOf(page, dialog, `${out}/03-role.png`);
            }
            await btn(page, t.gotIt).click();
        }
        const evil = l.names.map((_, i) => i).filter(i => EVIL.includes(roles[i]));
        const good = l.names.map((_, i) => i).filter(i => !EVIL.includes(roles[i]));

        // 第 2 次任務派一個壞人投失敗；其他隊伍全是好人（7 人局正好 4 個好人，第 4 次任務要 4 人）
        const sizes = [2, 3, 3, 4];
        for (const [round, size] of sizes.entries()) {
            let leader = -1;
            await expect.poll(async () => {
                for (const [i, page] of pages.entries()) if (await btn(page, new RegExp(`^${t.proposeTeam}`)).count()) leader = i;
                return leader;
            }).toBeGreaterThanOrEqual(0);
            const boss = pages[leader];
            // 隊長通常把自己放進隊伍：隊長是壞人就由他搞破壞
            const spoiler = round !== 1 ? -1 : evil.includes(leader) ? leader : evil[0];
            const goodFirst = [...good].sort((a, b) => Number(b === leader) - Number(a === leader));
            const team = round === 1 ? [spoiler, ...goodFirst.slice(0, 2)] : goodFirst.slice(0, size);
            // 否決的兩個人都不在隊伍裡、也不是隊長，投票與聊天才合理
            const against = l.names.map((_, i) => i).filter(i => !team.includes(i) && i !== leader).slice(0, 2);
            for (const i of team) await seat(boss, l.names[i]).click();
            await btn(boss, new RegExp(`^${t.proposeTeam}`)).click();
            for (const page of pages) await expect(btn(page, t.approve)).toBeEnabled();
            if (round === 1) {
                const phone = pages[PHONE];
                await phone.evaluate(() => scrollTo(0, 0));
                await settle(phone);
                await phone.screenshot({ path: `${out}/04-phone-vote.png` });
            }
            // 兩個人否決，其餘贊成
            for (const [i, page] of pages.entries()) await btn(page, against.includes(i) ? t.reject : t.approve).click();
            if (round === 1) {
                const asking = l.names.map((_, i) => i).filter(i => !against.includes(i));
                await say(asking[1], l.chat[1]);
                await say(against[0], l.chat[2]);
                await say(asking[2], l.chat[3]);
                const viewer = pages[asking[0]];
                await expect(viewer.getByText(t.teamApproved)).toBeVisible();
                await viewer.waitForTimeout(800); // 投票牌翻開
                await shotOf(viewer, scene(viewer), `${out}/05-vote-result.png`);
            }
            for (const [k, i] of team.entries()) {
                await btn(pages[i], i === spoiler ? t.questFail : t.questSuccess).click();
                if (k < team.length - 1) await expect(pages[i].getByText(t.cardPlayedWait)).toBeVisible();
            }
            // 減少動態效果時牌直接全開、只停 1.9 秒，馬上拍；拍完等它自己關掉
            const reveal = host.getByRole("dialog");
            await expect(reveal).toBeVisible();
            if (round === 1) {
                // 揭曉是全螢幕黑幕，只裁中間的標題到結果：整張縮進文章裡卡片會太小
                const top = (await reveal.getByRole("heading").boundingBox())!;
                const bottom = (await reveal.getByText(t.questFail, { exact: true }).boundingBox())!;
                const width = 640;
                const y = top.y - 32;
                await host.screenshot({
                    path: `${out}/06-quest-fail.png`,
                    clip: { x: top.x + top.width / 2 - width / 2, y, width, height: bottom.y + bottom.height + 32 - y },
                });
            }
            for (const page of pages) await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 10_000 });
        }

        // 刺客選梅林
        const assassin = pages[roles.indexOf("assassin")];
        await assassin.setViewportSize({ width: 1366, height: 900 }); // 刺客可能正好是手機那位，統一拍電腦版面
        await seat(assassin, l.names[roles.indexOf("merlin")]).click();
        await assassin.waitForTimeout(1000); // 桌面壓暗
        await shotOf(assassin, scene(assassin), `${out}/07-assassin.png`);
        await btn(assassin, t.confirmAssassinate).click();
        await expect(host.getByText(t.reason_evil_assassinate)).toBeVisible();
        await host.waitForTimeout(1500); // 名單逐列淡入
        await shotOf(host, host.getByRole("dialog"), `${out}/08-result.png`);

        for (const page of pages) await page.context().close();
    });
}
