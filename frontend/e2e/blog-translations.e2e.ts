import { BLOG_A, PASSWORD, expect, resetRateLimit, sql, test } from "./fixtures";
import type { APIRequestContext } from "@playwright/test";

// 文章翻譯：整條鏈走真的後端 PUT（scripts/kawa-post 用的就是這支）→ 前台依語系顯示 / fallback / SEO。
// 用自己的文章，不動 BLOG_A / BLOG_B
const ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const IMG_EN = "https://media.kawa.homes/e2e-translation-en.webp";
const API = process.env.API_URL;

async function put(request: APIRequestContext, data: object) {
    resetRateLimit("auth");
    const login = await request.post(`${API}/admin/auth`, { data: { name: "tester", password: PASSWORD } });
    const { access_token } = await login.json();
    const res = await request.put(`${API}/admin/blogs/${ID}`, {
        data,
        headers: { Authorization: `Bearer ${access_token}` },
    });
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

test.afterAll(() => {
    sql(`delete from blogs where id = '${ID}'`);
    sql(`delete from images where url = '${IMG_EN}'`);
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

test("只存原文不會洗掉翻譯與它的圖；translations 給 null 才刪", async ({ request }) => {
    const translated = () => sql(`select count(*) from blog_translations where blog_id = '${ID}' and locale = 'en'`);
    expect(imageStatus(), "只有英文版引用的圖要是使用中").toBe("active");

    expect(await put(request, { markdown: "# 翻譯測試\n\n改過的中文", tags: ["test"] })).toBe(204);
    expect(translated()).toBe("1");
    expect(imageStatus()).toBe("active");

    expect(await put(request, { markdown: "# 翻譯測試", tags: [], translations: { en: "  " } })).toBe(422);
    expect(await put(request, { markdown: "# 翻譯測試", tags: ["test"], translations: { en: null } })).toBe(204);
    expect(translated()).toBe("0");
    expect(imageStatus()).toBe("unused");
});
