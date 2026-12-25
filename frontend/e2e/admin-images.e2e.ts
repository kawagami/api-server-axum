import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { BLOG_A, expect, isAction, loginAdmin, sql, test } from "./fixtures";

// 圖片上傳整條路：瀏覽器壓縮（libs/client-image.ts）→ 逐張送 → 後端驗證落地（services/images.rs）。
// 2026-11-29 事故：手機壓縮失敗默默改送原檔、行動網路傳大檔斷線，而且一張失敗後面整批停。

/** 後端 UPLOAD_PATH（run.sh 指到這裡） */
const UPLOADS = path.join(__dirname, ".artifacts", "uploads");

type Upload = { name: string; mimeType: string; buffer: Buffer };
type Row = { id: number; storage_key: string; url: string; status: string; width: number; height: number; size_bytes: number };

/** 在瀏覽器的 canvas 畫一張圖；`noise` 讓它壓不小 */
async function draw(page: Page, opts: { width: number; height: number; color: string; type: string; noise?: boolean }): Promise<Buffer> {
    return Buffer.from(await page.evaluate(async ({ width, height, color, type, noise }) => {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, width, height);
        if (noise) {
            const image = ctx.getImageData(0, 0, width, height);
            for (let i = 0; i < image.data.length; i++) if (i % 4 !== 3) image.data[i] += Math.random() * 80 - 40;
            ctx.putImageData(image, 0, 0);
        }
        const blob = await canvas.convertToBlob({ type, quality: 0.8 });
        return new Promise<string>((done) => {
            const reader = new FileReader();
            reader.onload = () => done((reader.result as string).split(",")[1]);
            reader.readAsDataURL(blob);
        });
    }, opts), "base64");
}

/** 小圖：低於 512KB，前端跳過壓縮直接送 */
const smallPng = async (page: Page, name: string, color: string): Promise<Upload> => ({
    name,
    mimeType: "image/png",
    buffer: await draw(page, { width: 64, height: 48, color, type: "image/png" }),
});

/** 大圖 3200×2000：用雜訊撐過 512KB 的壓縮門檻（純色會被 JPEG 壓到幾十 KB） */
const bigJpeg = async (page: Page, name: string): Promise<Upload> => ({
    name,
    mimeType: "image/jpeg",
    buffer: await draw(page, { width: 3200, height: 2000, color: "#888", type: "image/jpeg", noise: true }),
});

/** 這個測試開始後新增的圖（seed 與其他測試的不算） */
let sinceId = 0;
const uploaded = (): Row[] =>
    JSON.parse(sql(`select coalesce(json_agg(i order by i.id), '[]') from
        (select id, storage_key, url, status, width, height, size_bytes from images where id > ${sinceId}) i`));

/** 數上傳請求，`fail(n)` 為 true 時讓第 n 個（從 1 起算）斷線。上傳是唯一帶 FormData（multipart）的操作 */
async function interceptUploads(page: Page, fail: (n: number) => boolean = () => false) {
    const seen = { count: 0 };
    await page.route("**/*", (route) => {
        const req = route.request();
        if (!isAction(req) || !req.headers()["content-type"]?.startsWith("multipart/form-data")) return route.fallback();
        seen.count++;
        return fail(seen.count) ? route.abort("internetdisconnected") : route.fallback();
    });
    return seen;
}

// 選檔框在伺服器輸出的 HTML 裡就有；React 接手前選檔，change 事件沒人收、整個流程不會開始，所以先等它掛上 props
const pick = async (page: Page, files: Upload[]) => {
    const input = page.locator('input[type="file"]');
    await expect.poll(() => input.evaluate((el) => Object.keys(el).some((k) => k.startsWith("__reactProps$")))).toBe(true);
    await input.setInputFiles(files);
};
const uploadButton = (page: Page) => page.getByRole("button", { name: "上傳圖片", exact: true });

test.beforeEach(async ({ page }) => {
    sinceId = Number(sql("select coalesce(max(id), 0) from images"));
    // 上傳後的網址指向正式站的圖片網域，測試不要真的打過去
    await page.route("https://media.kawa.homes/**", (route) => route.fulfill({ status: 204 }));
    await loginAdmin(page, "tester");
});

test.afterEach(() => {
    sql(`delete from images where id > ${sinceId}`);
});

test.describe("圖片頁", () => {
    test("大圖：瀏覽器壓成長邊 2560 的 WebP、後端原檔保留，刪除後 DB 與磁碟都消失", async ({ page }) => {
        // 記下瀏覽器編碼出來的大小：後端存的要一模一樣，才代表沒有第二次有損壓縮
        await page.addInitScript(() => {
            const w = window as unknown as { encoded: number[] };
            w.encoded = [];
            const original = HTMLCanvasElement.prototype.toBlob;
            HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
                original.call(this, (blob) => { if (blob) w.encoded.push(blob.size); callback(blob); }, type, quality);
            };
        });
        await page.goto("/admin/images");
        const big = await bigJpeg(page, "big.jpg");
        await pick(page, [big]);
        await uploadButton(page).click();
        await expect(page.getByText(/^2560×1600 · .* · WEBP$/)).toBeVisible({ timeout: 30_000 });
        await expect(page.getByText(/已選取/), "成功的要移出選取區").toBeHidden();

        const [row, ...rest] = uploaded();
        expect(rest).toEqual([]);
        expect(row).toMatchObject({ width: 2560, height: 1600, status: "unused" });
        expect(row.size_bytes).toBeLessThan(big.buffer.length);
        const encoded = await page.evaluate(() => (window as unknown as { encoded: number[] }).encoded);
        expect(encoded, "只編碼一次，後端存的就是那一份").toEqual([row.size_bytes]);

        const file = path.join(UPLOADS, row.storage_key);
        const bytes = readFileSync(file);
        expect(bytes.length).toBe(row.size_bytes);
        expect(bytes.toString("latin1", 8, 12)).toBe("WEBP");

        // 新圖插在清單最前面
        await page.getByRole("button", { name: "刪除圖片" }).first().click();
        await page.getByRole("dialog").getByRole("button", { name: "刪除", exact: true }).click();
        await expect(page.getByText(/^2560×1600/)).toBeHidden();
        expect(uploaded()).toEqual([]);
        expect(existsSync(file), "磁碟上的檔案也要刪掉").toBe(false);
    });

    test("瀏覽器壓縮失敗：改傳原檔並提醒，後端照樣轉成 WebP", async ({ page }) => {
        await page.addInitScript(() => {
            window.createImageBitmap = () => Promise.reject(new Error("E2E：模擬記憶體不足"));
        });
        await page.goto("/admin/images");
        await pick(page, [await bigJpeg(page, "big.jpg")]);
        await uploadButton(page).click();
        await expect(page.getByText(/1 張在瀏覽器壓縮失敗，已改傳原檔/)).toBeVisible({ timeout: 30_000 });

        const [row] = uploaded();
        // 後端只轉檔不縮圖，所以還是原尺寸
        expect(row).toMatchObject({ width: 3200, height: 2000 });
        expect(row.storage_key).toMatch(/\.webp$/);
    });

    test("短暫斷線：自動重試後成功，沒有錯誤訊息也不會多存一張", async ({ page }) => {
        const requests = await interceptUploads(page, (n) => n === 1);
        await page.goto("/admin/images");
        await pick(page, [await smallPng(page, "a.png", "#c33")]);
        await uploadButton(page).click();
        await expect(page.getByRole("button", { name: /重試 1/ })).toBeVisible();
        await expect(page.getByText(/已選取/)).toBeHidden();
        await expect(page.getByText(/上傳失敗/)).toBeHidden();
        expect(requests.count).toBe(2);
        expect(uploaded()).toHaveLength(1);
    });

    test("三張中第二張一直斷線：其餘照傳，只留失敗那張，按重試補上", async ({ page }) => {
        // 第 2～4 個請求 = 第二張的首次 + 自動重試 2 次
        const requests = await interceptUploads(page, (n) => n >= 2 && n <= 4);
        await page.goto("/admin/images");
        await pick(page, [await smallPng(page, "a.png", "#c33"), await smallPng(page, "b.png", "#3c3"), await smallPng(page, "c.png", "#33c")]);
        await uploadButton(page).click();

        await expect(page.getByText(/^1\/3 張上傳失敗：b\.png（連線中斷/)).toBeVisible({ timeout: 20_000 });
        expect(requests.count).toBe(5);
        expect(uploaded()).toHaveLength(2);
        await expect(page.getByText("已選取 1 張")).toBeVisible();

        await page.getByRole("button", { name: "重試剩下的 1 張" }).click();
        await expect(page.getByText(/已選取/)).toBeHidden();
        await expect(page.getByText(/上傳失敗/)).toBeHidden();
        expect(uploaded()).toHaveLength(3);
    });

    test("壞圖與超過上限的檔：各自顯示原因、不重試，不影響同批正常的圖", async ({ page }) => {
        const requests = await interceptUploads(page);
        await page.goto("/admin/images");
        await pick(page, [
            { name: "fake.png", mimeType: "image/png", buffer: Buffer.from("這不是圖片") },
            // GIF 不壓縮（會掉動畫），超過 9.5MB 在送出前就擋下
            { name: "huge.gif", mimeType: "image/gif", buffer: Buffer.alloc(9_600_000) },
            await smallPng(page, "ok.png", "#c33"),
        ]);
        await uploadButton(page).click();

        const error = page.getByText(/^2\/3 張上傳失敗/);
        await expect(error).toContainText(/fake\.png（[^）]*圖片/);
        await expect(error).toContainText(/huge\.gif（[^）]*（9\.2 MB） 超過單檔上限/);
        expect(requests.count, "壞圖送一次就好，超限的不送").toBe(2);
        expect(uploaded()).toHaveLength(1);
        await expect(page.getByText("已選取 2 張")).toBeVisible();
    });
});

test("刪除失敗：原因顯示在確認框裡、框留著可再按，關掉重開不殘留", async ({ page, actions }) => {
    const insert = (key: string) => sql(`insert into images (storage_key, url, status, owner_id, size_bytes, created_at, updated_at)
        select '${key}', 'https://media.kawa.homes/${key}', 'unused', id, 1000, now(), now() from users where name = 'tester'`);
    insert("e2e-delete.webp");
    await page.goto("/admin/images");
    const open = () => page.getByRole("button", { name: "刪除圖片" }).first().click();
    const dialog = page.getByRole("dialog");
    const confirm = dialog.getByRole("button", { name: "刪除", exact: true });
    const alert = dialog.getByRole("alert");

    await open();
    actions.drop();
    await confirm.click();
    await expect(alert).toHaveText("刪除失敗，請稍後再試");
    actions.restore();

    // 別的分頁先刪掉了：後端 404，要顯示後端的原因而不是通用文案
    sql("delete from images where storage_key = 'e2e-delete.webp'");
    await confirm.click();
    await expect(alert).not.toHaveText("刪除失敗，請稍後再試");
    await expect(alert).toHaveText(/\S/);
    await expect(dialog).toBeVisible();

    await dialog.getByRole("button", { name: "取消" }).click();
    await open();
    await expect(dialog).toBeVisible();
    await expect(alert).toBeHidden();

    insert("e2e-delete-2.webp");
    await page.reload();
    await open();
    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(uploaded()).toEqual([]);
});

test("編輯器上傳：插入 markdown，存檔後圖片轉使用中，從文章拿掉後轉回未使用", async ({ page }) => {
    const markdown = () => sql(`select markdown from blog_contents where blog_id = '${BLOG_A}' and locale = 'zh-TW'`);
    const original = markdown();
    await page.goto(`/admin/blogs/${BLOG_A}`);
    const editor = page.locator("textarea").first();
    const save = page.getByRole("button", { name: "存檔", exact: true });
    await expect(editor).toHaveValue(original);

    await pick(page, [await smallPng(page, "a.png", "#c33")]);
    await expect(editor).toHaveValue(/!\[image\]\(https:\/\/media\.kawa\.homes\/[0-9a-f-]+\.webp\)/);
    const [row] = uploaded();
    await expect(editor).toHaveValue(new RegExp(row.url.replace(/[.]/g, "\\.")));
    expect(row.status, "還沒存檔，不算被引用").toBe("unused");

    await save.click();
    await expect.poll(() => uploaded()[0].status).toBe("active");
    expect(markdown()).toContain(row.url);

    // 還原文章（後面的測試還要用），順便驗拿掉引用
    await editor.fill(original);
    await save.click();
    await expect.poll(markdown).toBe(original);
    await expect.poll(() => uploaded()[0].status).toBe("unused");
});
