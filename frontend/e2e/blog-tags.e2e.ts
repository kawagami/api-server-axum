import { PASSWORD, clearBlogCache, expect, loginAdmin, resetRateLimit, sql, test, withAdminPermissions, type AdminName } from "./fixtures";
import type { APIRequestContext } from "@playwright/test";

// 標籤多語系：文章只記代號，名稱依頁面語系顯示；寫入用名稱找標籤，沒有的自動建立。
// 用自己的文章與標籤，不動 seed 的
const ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const API = process.env.API_URL;

async function api(request: APIRequestContext, name: AdminName) {
    resetRateLimit("auth");
    const login = await request.post(`${API}/admin/auth`, { data: { name, password: PASSWORD } });
    const headers = { Authorization: `Bearer ${(await login.json()).access_token}` };
    return async (method: "POST" | "PUT" | "DELETE", path: string, data?: object) => {
        const res = await request.fetch(`${API}/admin/blogs${path}`, { method, data, headers });
        await clearBlogCache();
        return res.status();
    };
}

const putPost = (tags: string[]) => ({ markdown: "# 標籤測試\n\n內文", tags });
const postTags = () => sql(`select string_agg(t.slug, ',' order by bt.position)
    from blog_tags bt join tags t on t.id = bt.tag_id where bt.blog_id = '${ID}'`);

test.beforeAll(async ({ playwright }) => {
    const request = await playwright.request.newContext();
    const call = await api(request, "tester");
    expect(await call("POST", "/tags", { slug: "economy", labels: { "zh-TW": "經濟", en: "Economy", ja: "経済" } })).toBe(201);
    expect(await call("PUT", `/${ID}`, putPost(["經濟", "總體 經濟"]))).toBe(204);
    await request.dispose();
});

test.afterAll(async () => {
    sql(`delete from blogs where id = '${ID}'`);
    sql("delete from tags where slug not in ('test', 'cpp')");
    await clearBlogCache();
});

test("前台依語系顯示標籤名稱，沒翻譯的顯示中文", async ({ page }) => {
    for (const [locale, name] of [["zh-TW", "經濟"], ["en", "Economy"], ["ja", "経済"]]) {
        await page.goto(`/${locale}/blogs/${ID}`);
        const link = page.getByRole("link", { name, exact: true });
        await expect(link).toHaveAttribute("href", `/${locale}/blogs?tag=economy`);
        await expect(page.getByRole("link", { name: "總體 經濟", exact: true })).toBeVisible();
    }
    await page.goto("/en/blogs?tag=economy");
    await expect(page).toHaveTitle(/Economy/);
    await expect(page.getByRole("status").filter({ hasText: "Economy" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Economy/, pressed: true })).toBeVisible();
    await page.goto("/en");
    await expect(page.getByText("Economy", { exact: true }).first()).toBeVisible();
});

test("舊網址用名稱篩選會轉到代號，其他條件保留", async ({ page }) => {
    await page.goto(`/en/blogs?tag=${encodeURIComponent("經濟")}&sort=oldest`);
    await expect(page).toHaveURL(/\/en\/blogs\?tag=economy&sort=oldest$/);
    await expect(page.getByText("標籤測試").first()).toBeVisible();

    await page.goto(`/zh-TW/blogs/author/tester?tag=${encodeURIComponent("經濟")}`);
    await expect(page).toHaveURL(/\/zh-TW\/blogs\/author\/tester\?tag=economy$/);
    await expect(page.getByText("標籤測試").first()).toBeVisible();

    await page.goto("/zh-TW/blogs?tag=no-such-tag");
    await expect(page.getByText("目前沒有符合的文章")).toBeVisible();
});

test("搜尋比對任一語系的標籤名稱", async ({ request }) => {
    for (const q of ["econom", "経済"]) {
        const { data } = await (await request.get(`${API}/blogs`, { params: { q, locale: "zh-TW" } })).json();
        expect(data.map((b: { id: string }) => b.id), q).toEqual([ID]);
    }
});

test("存檔用名稱找標籤：任一語系與代號都是同一個，新的自動建立", async ({ request }) => {
    expect(postTags()).toBe("economy,總體-經濟");
    const call = await api(request, "tester");
    expect(await call("PUT", `/${ID}`, putPost(["New Tag", "ECONOMY", "経済", "new tag"]))).toBe(204);
    expect(postTags()).toBe("new-tag,economy");
    expect(sql("select label from tag_labels l join tags t on t.id = l.tag_id where t.slug = 'new-tag'")).toBe("New Tag");
    expect(await call("PUT", `/${ID}`, putPost(["字".repeat(51)]))).toBe(422);
    expect(postTags(), "失敗的存檔整筆不算").toBe("new-tag,economy");
    expect(await call("PUT", `/${ID}`, putPost(["經濟", "總體 經濟"]))).toBe(204);
});

test("新增標籤擋重複；一般管理員只能新增，不能改、併、刪", async ({ request }) => {
    const call = await api(request, "editor");
    expect(await call("POST", "/tags", { slug: "denied", labels: { "zh-TW": "沒權限" } }), "沒有 blog:update").toBe(403);
    await withAdminPermissions(["blog:update"], async () => {
        expect(await call("POST", "/tags", { slug: "travel", labels: { "zh-TW": "旅遊" } })).toBe(201);
        expect(await call("POST", "/tags", { slug: "travel2", labels: { "zh-TW": "旅遊" } }), "同名").toBe(409);
        expect(await call("POST", "/tags", { slug: "eco", labels: { "zh-TW": "Economy" } }), "跟別的語系同名").toBe(409);
        expect(await call("POST", "/tags", { slug: "Bad Slug", labels: { "zh-TW": "甲" } })).toBe(422);
        expect(await call("POST", "/tags", { slug: "only-en", labels: { en: "Only" } })).toBe(422);

        expect(await call("PUT", "/tags/travel", { slug: "trip", labels: { "zh-TW": "旅行" } })).toBe(403);
        expect(await call("POST", "/tags/travel/merge", { into: "economy" })).toBe(403);
        expect(await call("DELETE", "/tags/travel")).toBe(403);
        expect(sql("select count(*) from tags where slug = 'travel'")).toBe("1");
    });
});

test("一般管理員的後台看不到標籤管理，但篩選下拉照常", async ({ page }) => {
    await withAdminPermissions(["blog:read", "blog:update"], async () => {
        await loginAdmin(page, "editor");
        await page.goto("/admin/blogs");
        await expect(page.locator("#blog-tag option", { hasText: "經濟（1）" }).first()).toBeAttached();
        await expect(page.getByText("管理標籤")).toHaveCount(0);
    });
});

test("後台補翻譯、合併：前台立刻反映，編輯器顯示中文名稱", async ({ page }) => {
    await page.goto(`/en/blogs/${ID}`);
    await expect(page.getByRole("link", { name: "總體 經濟", exact: true })).toBeVisible();

    await loginAdmin(page, "tester");
    await page.goto("/admin/blogs");
    await page.locator("summary").filter({ hasText: "管理標籤" }).click();
    // 自動產生的代號是中文：只補翻譯、不改代號也要存得進去
    await page.getByLabel("編輯 總體 經濟").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("英文名稱").fill("Macro");
    await dialog.getByRole("button", { name: "儲存" }).click();
    await expect(page.getByText("已更新標籤「總體 經濟」")).toBeVisible();
    await page.goto(`/en/blogs/${ID}`);
    await expect(page.getByRole("link", { name: "Macro", exact: true }), "前台要立刻是新名稱（寫入後清快取）").toBeVisible();

    await page.goto(`/admin/blogs/${ID}`);
    await expect(page.getByLabel("移除 總體 經濟")).toBeVisible();

    await page.goto("/admin/blogs");
    await page.locator("summary").filter({ hasText: "管理標籤" }).click();
    await page.getByLabel("編輯 總體 經濟").click();
    await dialog.getByLabel("併進另一個標籤").selectOption("economy");
    await dialog.getByRole("button", { name: "合併" }).click();
    await expect(page.getByText("已將 1 篇文章的「總體 經濟」併進「經濟」")).toBeVisible();
    expect(postTags(), "兩個都有的文章只留一個").toBe("economy");
    await page.goto(`/en/blogs/${ID}`);
    await expect(page.getByRole("link", { name: "Macro", exact: true })).toHaveCount(0);
});

test("側欄標籤超過 15 個先收合，展開才全列", async ({ page }) => {
    sql(`with t as (insert into tags (slug) select 'many-' || lpad(n::text, 2, '0') from generate_series(1, 20) n returning id, slug),
              l as (insert into tag_labels select id, 'zh-TW', slug from t)
         insert into blog_tags select '${ID}', id, 100 + row_number() over (order by slug) from t`);
    await clearBlogCache();
    // 選中的排在後面也看得到
    await page.goto("/zh-TW/blogs?tag=many-20");
    const sidebar = page.locator("aside");
    await expect(sidebar.getByRole("button", { name: /^many-20/ })).toBeVisible();
    await expect(sidebar.getByRole("button", { name: /^many-19/ })).toHaveCount(0);
    await sidebar.getByRole("button", { name: /^更多標籤/ }).click();
    await expect(sidebar.getByRole("button", { name: /^many-19/ })).toBeVisible();
    await sidebar.getByRole("button", { name: "收合" }).click();
    await expect(sidebar.getByRole("button", { name: /^many-19/ })).toHaveCount(0);
});
