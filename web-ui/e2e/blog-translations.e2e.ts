import { execFileSync } from "node:child_process";
import { BLOG_A, PASSWORD, clearBlogCache, expect, resetRateLimit, sql, test } from "./fixtures";
import type { APIRequestContext } from "@playwright/test";

// 文章翻譯：整條鏈走真的後端 PUT（scripts/kawa-post 用的就是這支）→ 前台依語系顯示 / fallback / SEO。
// 用自己的文章，不動 BLOG_A / BLOG_B
const ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
/** 英文原創、沒有翻譯 */
const ID_EN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const IMG_EN = "https://media.kawa.homes/e2e-translation-en.webp";
const API = process.env.API_URL;

async function put(request: APIRequestContext, data: object, id = ID) {
    resetRateLimit("auth");
    const login = await request.post(`${API}/admin/auth`, { data: { name: "tester", password: PASSWORD } });
    const { access_token } = await login.json();
    const res = await request.put(`${API}/admin/blogs/${id}`, {
        data,
        headers: { Authorization: `Bearer ${access_token}` },
    });
    await clearBlogCache();
    return res.status();
}

const imageStatus = () => sql(`select status from images where url = '${IMG_EN}'`);

test.beforeAll(async ({ playwright }) => {
    sql(`insert into images (storage_key, url, status, owner_id, size_bytes, created_at, updated_at)
         select 'e2e-translation-en.webp', '${IMG_EN}', 'unused', id, 1000, now(), now() from users where name = 'tester'`);
    const request = await playwright.request.newContext();
    expect(await put(request, {
        markdown: "# 翻譯測試\n\n中文內文",
        tags: ["test"],
        translations: { en: `# Translation test\n\nEnglish body\n\n![chart](${IMG_EN})` },
    })).toBe(204);
    await request.dispose();
});

test.afterAll(async () => {
    sql(`delete from blogs where id in ('${ID}', '${ID_EN}')`);
    sql(`delete from images where url = '${IMG_EN}'`);
    await clearBlogCache();
});

const NOTICE = { ja: "中国語の原文を表示しています", en: "Showing the original in Chinese" };

test("有翻譯的語系顯示翻譯，hreflang 只列有翻譯的語系", async ({ page }) => {
    await page.goto(`/en/blogs/${ID}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Translation test");
    await expect(page.getByText("English body")).toBeVisible();
    await expect(page.getByText(NOTICE.en)).toHaveCount(0);
    await expect(page).toHaveTitle(/^Translation test/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`/en/blogs/${ID}$`));
    const langs = await page.locator('link[rel="alternate"][hreflang]').evaluateAll((els) =>
        els.map((e) => e.getAttribute("hreflang")).sort());
    expect(langs).toEqual(["en", "x-default", "zh-TW"]);

    await page.goto("/en/blogs");
    await expect(page.getByText("Translation test").first()).toBeVisible();
});

test("沒有翻譯的語系顯示原文、有提示、canonical 指回原文", async ({ page }) => {
    await page.goto(`/ja/blogs/${ID}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("翻譯測試");
    await expect(page.getByText(NOTICE.ja)).toBeVisible();
    await expect(page.locator("article")).toHaveAttribute("lang", "zh-TW");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`/zh-TW/blogs/${ID}$`));

    // 完全沒有翻譯的文章在 en 也是同一套
    await page.goto(`/en/blogs/${BLOG_A}`);
    await expect(page.getByText(NOTICE.en)).toBeVisible();

    await page.goto(`/zh-TW/blogs/${ID}`);
    await expect(page.getByText("中文內文")).toBeVisible();
    await expect(page.getByRole("note")).toHaveCount(0);
});

test("sitemap 有 build 之後才發的文章，且只列有內容的語系", async ({ request }) => {
    // 這篇是 beforeAll 才建的：sitemap 若在 build 時預渲染就不會有它
    const xml = await (await request.get("/sitemap.xml")).text();
    const locales = [...xml.matchAll(new RegExp(`<loc>[^<]*/([^/]+)/blogs/${ID}</loc>`, "g"))].map((m) => m[1]).sort();
    expect(locales).toEqual(["en", "zh-TW"]);
});

test("只存原文不會洗掉翻譯與它的圖；translations 給 null 才刪", async ({ request }) => {
    const translated = () => sql(`select count(*) from blog_contents where blog_id = '${ID}' and locale = 'en'`);
    expect(imageStatus(), "只有英文版引用的圖要是使用中").toBe("active");

    expect(await put(request, { markdown: "# 翻譯測試\n\n改過的中文", tags: ["test"] })).toBe(204);
    expect(translated()).toBe("1");
    expect(imageStatus()).toBe("active");

    expect(await put(request, { markdown: "# 翻譯測試", tags: [], translations: { en: "  " } })).toBe(422);
    expect(await put(request, { markdown: "# 翻譯測試", tags: ["test"], translations: { en: null } })).toBe(204);
    expect(translated()).toBe("0");
    expect(imageStatus()).toBe("unused");
    expect(sql(`select count(*) from blog_contents where blog_id = '${ID}' and locale = 'zh-TW'`), "原文還在").toBe("1");
});

test("英文原創文章：原文語系不是中文時，fallback、SEO 與後續存檔都以英文為準", async ({ page, request }) => {
    expect(await put(request, { markdown: "# English original\n\nzebrafish", tags: ["test"], locale: "en" }, ID_EN)).toBe(204);

    await page.goto(`/zh-TW/blogs/${ID_EN}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("English original");
    await expect(page.getByText("這篇文章還沒有中文版，以下顯示英文原文")).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`/en/blogs/${ID_EN}$`));
    await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute("href", new RegExp(`/en/blogs/${ID_EN}$`));

    // 補中文翻譯；不帶 locale（後台編輯器）時原文仍是英文
    expect(await put(request, {
        markdown: "# English original\n\nzebrafish", tags: ["test"], translations: { "zh-TW": "# 中文翻譯\n\n斑馬魚" },
    }, ID_EN)).toBe(204);
    expect(sql(`select original_locale from blogs where id = '${ID_EN}'`)).toBe("en");
    const doc = await (await request.get(`${API}/blogs/${ID_EN}?locale=zh-TW`)).json();
    expect([doc.title, doc.locale, doc.locales]).toEqual(["中文翻譯", "zh-TW", ["en", "zh-TW"]]);

    // 搜尋比對任一語系的內文，標題照要求的語系顯示
    const found = await (await request.get(`${API}/blogs?q=zebrafish&locale=zh-TW`)).json();
    expect([found.total, found.data.map((b: { title: string }) => b.title)]).toEqual([1, ["中文翻譯"]]);

    // 原文語系不能改、也不能放進 translations
    expect(await put(request, { markdown: "# x", tags: [], locale: "zh-TW" }, ID_EN)).toBe(422);
    expect(await put(request, { markdown: "# x", tags: [], translations: { en: "# y" } }, ID_EN)).toBe(422);
    expect(await put(request, { markdown: "# x", tags: [], translations: { en: null } }, ID_EN)).toBe(422);
});

test("兩篇共用一張圖：從一篇移除或刪掉一篇都仍是使用中，最後一篇也不用了才標 unused", async ({ request }) => {
    const withImage = { markdown: `# 共用圖\n\n![x](${IMG_EN})`, tags: ["test"] };
    const without = { markdown: "# 共用圖\n\n沒有圖", tags: ["test"] };
    for (const id of [ID, ID_EN]) sql(`delete from blogs where id = '${id}'`);

    expect(await put(request, withImage)).toBe(204);
    expect(await put(request, withImage, ID_EN)).toBe(204);
    expect(await put(request, without)).toBe(204);
    expect(imageStatus(), "另一篇還在用").toBe("active");

    // 寬限從這一刻起算，不是上傳時間
    sql(`update images set created_at = now() - interval '1 year', updated_at = now() - interval '1 year' where url = '${IMG_EN}'`);
    expect(await put(request, without, ID_EN)).toBe(204);
    expect(imageStatus()).toBe("unused");
    expect(sql(`select updated_at > now() - interval '1 minute' from images where url = '${IMG_EN}'`)).toBe("t");
});

test("JSON body：匿名端點 2MB 就擋，文章存檔可以更大；不合格的 x-request-id 不沿用", async ({ request }) => {
    const big = "字".repeat(1024 * 1024); // 3MB
    // 後端讀到上限就回 413 並關連線，Playwright 還在送就會當成連線錯誤；curl 會照樣讀回應
    const status = execFileSync("curl", [
        "-s", "-o", "/dev/null", "-w", "%{http_code}", "-H", "content-type: application/json", "--data-binary", "@-",
        `${API}/member/vocab/runs`,
    ], { input: JSON.stringify({ mode: big }), encoding: "utf8" });
    expect(status).toBe("413");
    expect(await put(request, { markdown: `# 大文章\n\n${big}`, tags: ["test"] })).toBe(204);
    sql(`delete from blogs where id = '${ID}'`);

    const echoed = async (id: string) =>
        (await request.get(`${API}/health`, { headers: { "x-request-id": id } })).headers()["x-request-id"];
    expect(await echoed("trace-42")).toBe("trace-42");
    expect(await echoed("a".repeat(5000))).toMatch(/^[0-9a-f-]{36}$/);
});
