/**
 * 部落格截圖共用的東西（`pnpm shots`，見 e2e/shots.sh）。這些坑都踩過：
 * - 2 倍解析度：1 倍在 Retina／手機上看起來是糊的
 * - `boundingBox()` 是相對可視範圍，`fullPage` 的 clip 要整頁座標，捲動過就裁錯位置
 * - 拍之前把滑鼠移開、取消焦點：不然會拍到 hover 底色與輸入框的焦點框
 * - 網址框裡是 localhost：給讀者看的圖換成正式站網域
 * - 背景粒子動畫會隨機入鏡：開 reduced motion 讓它隱藏
 * - 本機的主題色來自 seed，跟正式站不一定一樣：要跟讀者看到的一樣，功能上線後用 SHOTS_BASE_URL 拍正式站
 */
import fs from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";

export const SITE = "https://kawa.homes";

/** 輸出目錄：`docs/blog-drafts/<名稱>/<語系>/`（shots.sh 設 SHOTS_OUT），不存在就建 */
export function outDir(name: string, locale: string): string {
    const root = process.env.SHOTS_OUT;
    if (!root) throw new Error("SHOTS_OUT 未設定：截圖要用 e2e/shots.sh 跑（pnpm shots）");
    const dir = path.join(root, name, locale);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

export interface ShotView {
    width?: number;
    height?: number;
    mobile?: boolean;
    scheme?: "light" | "dark";
}

/** 2 倍解析度的新分頁；預設電腦寬度、淺色 */
export async function newShotPage(browser: Browser, view: ShotView = {}): Promise<Page> {
    const { width = 1366, height = 900, mobile = false, scheme = "light" } = view;
    const context = await browser.newContext({
        viewport: { width, height },
        deviceScaleFactor: 2,
        isMobile: mobile,
        hasTouch: mobile,
        colorScheme: scheme,
        // 背景粒子（葉子、泡泡）在 reduced motion 下整個隱藏：不然每張圖隨機拍到幾顆
        reducedMotion: "reduce",
        locale: "zh-TW",
        timezoneId: "Asia/Taipei",
    });
    return context.newPage();
}

/** 截圖前：滑鼠移到角落、取消焦點 */
export async function settle(page: Page): Promise<void> {
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** 元素在整頁的位置（含捲動量），給 fullPage 的 clip 用 */
export async function pageBox(locator: Locator) {
    return locator.evaluate(el => {
        const r = el.getBoundingClientRect();
        return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height };
    });
}

/**
 * 拍 `top` 到 `bottom` 之間的區塊，左右對齊 `frame`（通常是卡片）。
 * padTop / padBottom 是上下留白；padX 往左右多留（frame 自己沒有內距時用，例如標題貼齊卡片邊緣）。
 */
export async function shotBetween(
    page: Page,
    opts: { frame: Locator; top: Locator; bottom: Locator; path: string; padTop?: number; padBottom?: number; padX?: number },
): Promise<void> {
    const { frame, top, bottom, path: file, padTop = 16, padBottom = 16, padX = 0 } = opts;
    await settle(page);
    const f = await pageBox(frame);
    const t = await pageBox(top);
    const b = await pageBox(bottom);
    const x = Math.max(0, f.x - padX);
    const y = Math.max(0, t.y - padTop);
    await page.screenshot({
        path: file,
        fullPage: true,
        clip: { x, y, width: f.width + padX * 2, height: b.y + b.height + padBottom - y },
    });
}

/** 單一元素截圖（先 settle） */
export async function shotOf(page: Page, locator: Locator, file: string): Promise<void> {
    await settle(page);
    await locator.screenshot({ path: file });
}

/** 輸入框裡的本機網址換成正式站（只改 DOM 顯示值，React 不會重繪回去；截完就別再操作那個框） */
export async function showSiteOrigin(input: Locator): Promise<void> {
    await input.evaluate((el: HTMLInputElement, site) => {
        el.value = el.value.replace(/^https?:\/\/[^/]+/, site);
    }, SITE);
}
