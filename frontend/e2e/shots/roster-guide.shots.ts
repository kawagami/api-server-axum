/**
 * 「排班工具使用說明」的截圖（docs/blog-drafts/published/roster-guide*.md 引用的 01～11）。
 * 排班 UI 改了就重拍：`pnpm shots roster-guide`（已上線可加 SHOTS_BASE_URL=https://kawa.homes）。
 * 姓名全是虛構的；自動排班每次結果不同，文章裡不要寫死排出來的格子。
 */
import { expect, test } from "@playwright/test";
import { newShotPage, outDir, settle, shotBetween, shotOf, showSiteOrigin } from "./helpers";

const NAME = "roster-guide";
const MONTH = "2027-01";

const L = {
    "zh-TW": {
        names: ["陳怡君", "林志明", "黃雅婷", "張家豪", "李佳穎", "王俊傑", "吳淑芬", "劉建宏", "蔡宜蓁"],
        staffLabel: /^人員（\d+ 位）/, add: "加入", canWork: (n: string) => `${n} 可上的班`,
        title: "表頭名稱（列印用）", titleValue: "放射科", holiday: /切換假日/, colon: "：",
        off: /^休\s+休假/, night: /^N\s+大夜/, solve: "自動排班", print: "列印", allGood: "每班人數都夠",
        needWeekday: /^白班 平日人數/, share: "分享連結", link: /^分享連結（/, copied: "已複製連結",
        done: /每班人數都夠|這份班表有/,
        annual: /^特\s+特休/, sick: /^病\s+病假/, lockFrom: "從 1 日鎖到", lock: "鎖住",
    },
    en: {
        names: ["Alice", "Ben", "Chloe", "David", "Emma", "Frank", "Grace", "Henry", "Ivy"],
        staffLabel: /^Staff \(\d+\)/, add: "Add", canWork: (n: string) => `Shifts ${n} can work`,
        title: "Heading (for printing)", titleValue: "Radiology", holiday: /Toggle holiday/, colon: ":",
        off: /^Off\s+Day off/, night: /^N\s+Night/, solve: "Auto-fill", print: "Print", allGood: "Every shift is fully staffed",
        needWeekday: /^Day Weekdays/, share: "Share link", link: /^Share link \(/, copied: "Link copied",
        done: /Every shift is fully staffed|This roster has|things to check/,
        annual: /^AL\s+Annual leave/, sick: /^SL\s+Sick leave/, lockFrom: "Lock from the 1st through", lock: "Lock",
    },
    ja: {
        names: ["佐藤", "鈴木", "高橋", "田中", "伊藤", "渡辺", "山本", "中村", "小林"],
        staffLabel: /^スタッフ（\d+ 人）/, add: "追加", canWork: (n: string) => `${n} の勤務可能な勤務`,
        title: "表題（印刷用）", titleValue: "放射線科", holiday: /休日に切り替え/, colon: "：",
        off: /^休\s+休み/, night: /^N\s+深夜/, solve: "自動作成", print: "印刷", allGood: "どの勤務も人数が足りていて",
        needWeekday: /^日勤 平日の人数/, share: "共有リンク", link: /^共有リンク（/, copied: "リンクをコピーしました",
        done: /どの勤務も人数が足りて|注意点が/,
        annual: /^有\s+有給/, sick: /^病\s+病欠/, lockFrom: "固定する範囲：1 日～", lock: "固定する",
    },
} as const;

type Loc = keyof typeof L;

/**
 * 固定排 2027 年 1 月：月份一變，截圖裡的日期、星期、假日數都會跟文章對不上。
 * 種的是第 1 版存檔（沒有假別），順便走一次升級：預設假別照語系補上。
 */
async function openRoster(page: import("@playwright/test").Page, locale: Loc) {
    await page.addInitScript(month => {
        if (!localStorage.getItem("tools:roster")) {
            localStorage.setItem("tools:roster", JSON.stringify({
                version: 1,
                shifts: [
                    { id: "D", code: "D", name: "", weekday: 3, holiday: 2 },
                    { id: "E", code: "E", name: "", weekday: 2, holiday: 1 },
                    { id: "N", code: "N", name: "", weekday: 1, holiday: 1 },
                ],
                staff: [],
                forbidden: ["E>D", "N>D", "N>E"],
                maxConsecutive: 6,
                offDefault: null,
                title: "",
                month,
                sheets: {},
            }));
        }
    }, MONTH);
    await page.goto(`/${locale}/tools/roster`);
}

async function addStaff(page: import("@playwright/test").Page, locale: Loc) {
    const l = L[locale];
    await page.getByLabel(l.staffLabel).fill(l.names.join("\n"));
    await page.getByRole("button", { name: l.add, exact: true }).click();
    await page.getByLabel(l.title).fill(l.titleValue);
}

for (const locale of Object.keys(L) as Loc[]) {
    const l = L[locale];

    test(`${locale}：01～06 設定、預填、排班、問題、列印`, async ({ browser }) => {
        const out = outDir(NAME, locale);
        const page = await newShotPage(browser);
        await openRoster(page, locale);
        // 卡片截圖不要黏著的 header 與 toast
        await page.addStyleTag({ content: "header, .skip-link { display: none !important } .fixed.bottom-6 { display: none !important }" });

        await addStaff(page, locale);
        // 第一位只上白班
        const group = page.getByRole("group", { name: l.canWork(l.names[0]) });
        await group.getByRole("button", { name: "E", exact: true }).click();
        await group.getByRole("button", { name: "N", exact: true }).click();

        const setup = page.locator("details").first();
        const staffList = setup.locator("ul").first();
        await shotBetween(page, { frame: setup, top: setup.locator("summary"), bottom: staffList.locator("xpath=following-sibling::p[1]"), path: `${out}/01-staff.png` });
        await shotBetween(page, {
            frame: setup,
            top: setup.locator("h3").first(),
            bottom: setup.locator("h3").last().locator("xpath=following-sibling::p[1]"),
            path: `${out}/02-rules.png`,
        });

        await setup.locator("summary").click();
        const grid = page.locator("section").filter({ has: page.getByRole("button", { name: l.solve, exact: true }) });

        // 元旦標成假日；預假用「休」、固定班用「N」、特休與病假用假別的筆
        await page.getByRole("button", { name: l.holiday }).first().click();
        const cell = (name: string, day: number) => page.getByRole("button", { name: new RegExp(`^${name} 1/${day}${l.colon}`) });
        await page.getByRole("button", { name: l.off }).click();
        for (const d of [5, 6, 7]) await cell(l.names[1], d).click();
        for (const d of [14, 15]) await cell(l.names[2], d).click();
        await cell(l.names[6], 22).click();
        await page.getByRole("button", { name: l.night }).click();
        for (const d of [10, 11, 12]) await cell(l.names[3], d).click();
        await page.getByRole("button", { name: l.annual }).click();
        for (const d of [18, 19]) await cell(l.names[4], d).click();
        await page.getByRole("button", { name: l.sick }).click();
        await cell(l.names[5], 8).click();
        await shotOf(page, grid, `${out}/03-prefill.png`);

        await page.getByRole("button", { name: l.solve, exact: true }).click();
        await expect(page.getByText(l.allGood)).toBeVisible({ timeout: 20_000 });
        await shotOf(page, grid, `${out}/04-result.png`);

        // 列印：拿隱藏 iframe 的 HTML 另開一頁，照 A4 橫向比例拍
        await page.getByRole("button", { name: l.print, exact: true }).click();
        const html = await page.evaluate(() => [...document.querySelectorAll("iframe")].at(-1)?.contentDocument?.documentElement.outerHTML ?? "");
        const printPage = await browser.newPage({ viewport: { width: 1123, height: 794 }, deviceScaleFactor: 1.5 });
        await printPage.setContent(html.replace("<body>", '<body style="padding:30px;background:#fff">'));
        await printPage.locator("body").screenshot({ path: `${out}/06-print.png` });
        await printPage.close();

        // 月中有人請病假：第 8 位 1/20、1/21 病假，鎖住 1～19 日再排一次
        for (const d of [20, 21]) await cell(l.names[7], d).click();
        await page.getByLabel(l.lockFrom).selectOption("18");
        await page.getByRole("button", { name: l.lock, exact: true }).click();
        const lockHint = page.getByLabel(l.lockFrom).locator("xpath=../following-sibling::p[1]");
        await shotBetween(page, { frame: grid, top: grid.locator("h2").first(), bottom: lockHint, path: `${out}/10-lock.png` });
        await page.getByRole("button", { name: l.solve, exact: true }).click();
        await expect(page.getByText(l.done).first()).toBeVisible({ timeout: 20_000 });
        await shotOf(page, grid, `${out}/11-relock-result.png`);

        // 人手不夠：白班平日改成 5 人再排一次
        await setup.locator("summary").click();
        await page.getByLabel(l.needWeekday).fill("5");
        await setup.locator("summary").click();
        await page.getByRole("button", { name: l.solve, exact: true }).click();
        const issues = grid.locator("div[role=status]").first();
        await expect(issues).toBeVisible({ timeout: 20_000 });
        await shotBetween(page, { frame: grid, top: grid.locator("tfoot"), bottom: issues, path: `${out}/05-issues.png`, padTop: 1 });
        await page.context().close();
    });

    test(`${locale}：07～09 分享連結、同事看到的表（電腦、手機）`, async ({ browser }) => {
        const out = outDir(NAME, locale);
        const page = await newShotPage(browser);
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await openRoster(page, locale);
        await addStaff(page, locale);
        await page.getByRole("button", { name: l.solve, exact: true }).click();
        await expect(page.getByText(l.done).first()).toBeVisible({ timeout: 20_000 });
        await page.getByRole("button", { name: l.share, exact: true }).click();
        await expect(page.getByText(l.copied)).toBeHidden({ timeout: 8_000 });

        const input = page.getByLabel(l.link);
        const url = await input.inputValue();
        await showSiteOrigin(input);
        const panel = input.locator("xpath=ancestor::div[2]");
        const card = panel.locator("xpath=ancestor::section[1]");
        await shotBetween(page, { frame: card, top: card.locator("h2").first(), bottom: panel, path: `${out}/07-share.png`, padX: 16 });

        const viewer = await page.context().newPage();
        await viewer.goto(url);
        await expect(viewer.getByRole("table")).toBeVisible();
        const section = viewer.locator("main section").first();
        await shotBetween(viewer, { frame: section, top: viewer.locator("main h1"), bottom: section, path: `${out}/08-view.png`, padX: 16 });

        const mobile = await newShotPage(browser, { width: 390, height: 844, mobile: true });
        await mobile.goto(url);
        await expect(mobile.getByRole("table")).toBeVisible();
        await settle(mobile);
        await mobile.screenshot({ path: `${out}/09-view-phone.png` });
        await Promise.all([page.context().close(), mobile.context().close()]);
    });
}
