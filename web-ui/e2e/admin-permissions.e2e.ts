import { PASSWORD, adminId, count, expect, loginAdmin, redis, resetRateLimit, sql, test, withAdminPermissions, withoutAdminPermission, waitTokenRefresh } from "./fixtures";

// 一般 admin（editor）：後端 403 的原因要原樣顯示，不能被通用文案蓋掉；session 被撤銷要導回登入頁
test.beforeEach(async ({ page }) => {
    await loginAdmin(page, "editor");
});

test("單字上下架：沒送達、後端 403、成功三種結果", async ({ page, actions }) => {
    await page.goto("/admin/vocab");
    const toggle = page.locator("table button", { hasText: /^(下架|上架)$/ }).first();
    const before = await toggle.textContent();
    const alerts = page.locator('[role="alert"]');

    actions.drop();
    await toggle.click();
    await expect(page.getByText("上下架失敗，請稍後再試")).toBeVisible();
    actions.restore();

    await withoutAdminPermission("vocab", "update", async () => {
        await toggle.click();
        await expect(alerts.filter({ hasText: "權限不足" })).toBeVisible();
        await expect(toggle).toHaveText(before!);
    });

    await toggle.click();
    await expect(toggle).not.toHaveText(before!);
    await expect(page.getByText("上下架失敗，請稍後再試")).toBeHidden();
});

test("刪訊息：後端 403 顯示原因，補回權限後刪除成功", async ({ page }) => {
    await page.goto("/admin/messages");
    const before = count("messages");
    const deleteFirst = async () => {
        await page.locator("table button", { hasText: /^刪除$/ }).first().click();
        await page.getByRole("button", { name: "刪除", exact: true }).last().click();
    };

    await withoutAdminPermission("message", "delete", async () => {
        await deleteFirst();
        await expect(page.locator('[role="alert"]').filter({ hasText: "權限不足" })).toBeVisible();
        expect(count("messages")).toBe(before);
    });

    await page.reload();
    await deleteFirst();
    await expect.poll(() => count("messages")).toBe(before - 1);
});

test("session 被撤銷：下一個寫入導回登入頁並帶 redirect", async ({ page }) => {
    const refreshed = waitTokenRefresh(page);
    await page.goto("/admin/vocab");
    const toggle = page.locator("table button", { hasText: /^(下架|上架)$/ }).first();
    await toggle.waitFor();
    await refreshed;
    redis("del", `user:login:${adminId("editor")}`);
    await toggle.click();
    await expect(page).toHaveURL(/\/admin\/login\?redirect=%2Fadmin%2Fvocab/);
});

test("管理員頁：只有 user:read 照樣能看清單，缺的權限對應的欄位與按鈕不出現", async ({ page }) => {
    // 用會重試的斷言：loading.tsx 的骨架表格也有 thead，載入完才會換成真的
    const headers = page.locator("thead th");
    await withAdminPermissions(["user:read"], async () => {
        await page.goto("/admin/users");
        await expect(page.getByRole("cell", { name: "editor", exact: true })).toBeVisible();
        await expect(headers).toHaveText(["ID", "名稱", "Email"]);
        await expect(page.getByRole("button", { name: "新增管理員" })).toBeHidden();
    });
    // 有 role:read 才看得到角色，沒有 role:assign 只能看、不能展開編輯
    await withAdminPermissions(["user:read", "role:read"], async () => {
        await page.goto("/admin/users");
        await expect(headers).toHaveText(["ID", "名稱", "Email", "角色"]);
        await expect(page.getByRole("row", { name: /tester/ })).toContainText("超級管理員");
        await expect(page.getByRole("button", { name: /的角色：/ })).toHaveCount(0);
    });
});

test("一般 admin 就算有 user:delete、role:assign，也刪不了 super_admin、拔不掉他的角色", async ({ request }) => {
    resetRateLimit("auth");
    const api = process.env.API_URL;
    const login = await request.post(`${api}/admin/auth`, { data: { name: "editor", password: PASSWORD } });
    const headers = { Authorization: `Bearer ${(await login.json()).access_token}` };
    const target = `${api}/admin/users/${adminId("tester")}`;
    const roles = () => sql(`select count(*) from user_roles where user_id = ${adminId("tester")}`);
    expect(roles()).toBe("1");

    expect((await request.delete(target, { headers })).status()).toBe(403);
    await withAdminPermissions(["role:assign"], async () => {
        const res = await request.put(`${target}/roles`, { headers, data: { role_ids: [] } });
        expect(res.status()).toBe(403);
        expect(await res.text()).toContain("只有 super_admin");
    });
    expect(roles()).toBe("1");
});

test("只有檢視權限：圖片、Torrent、角色、設定頁不出現（或停用）會被擋的按鈕", async ({ page }) => {
    // 圖片與 Torrent 清單都只列自己的
    sql(`insert into torrents (info_hash, magnet_uri, name, status, created_by, owner_id)
        values ('readonly', 'magnet:?readonly', '唯讀測試', 'failed', 'editor', ${adminId("editor")})`);
    sql(`insert into images (storage_key, url, status, owner_id, size_bytes, created_at, updated_at)
        values ('readonly.webp', 'https://media.kawa.homes/readonly.webp', 'active', ${adminId("editor")}, 1000, now(), now())`);
    const has = (pair: string) => {
        const [resource, action] = pair.split(":");
        return sql(`select count(*) from role_permissions rp join permissions p on p.id = rp.permission_id
            where rp.role_id = (select id from roles where name = 'admin') and p.resource = '${resource}' and p.action = '${action}'`) !== "0";
    };
    const writes = ["image:create", "image:delete", "torrent:create", "torrent:delete", "role:create", "role:update", "role:delete", "setting:update", "platform:update"];
    const reads = ["image:read", "torrent:read", "role:read", "setting:read", "platform:read"];
    const check = async () => {
        await page.goto("/admin/images");
        await expect(page.getByRole("button", { name: "複製連結" }).first()).toBeVisible();
        await expect(page.getByRole("button", { name: "刪除圖片" })).toHaveCount(0);
        await expect(page.locator('main input[type="file"]')).toHaveCount(0);

        await page.goto("/admin/torrents");
        await expect(page.getByText("唯讀測試").first()).toBeVisible();
        await expect(page.getByRole("button", { name: "刪除「唯讀測試」" })).toHaveCount(0);
        await expect(page.locator('main button[title^="重試"]')).toHaveCount(0);
        await expect(page.locator("main form")).toHaveCount(0);

        await page.goto("/admin/roles");
        await expect(page.locator("main button[aria-expanded]").first()).toBeVisible();
        await expect(page.locator("main form")).toHaveCount(0);
        await expect(page.getByRole("button", { name: /^刪除角色/ })).toHaveCount(0);

        for (const url of ["settings", "platform"]) {
            await page.goto(`/admin/${url}`);
            await expect(page.getByText("你只有檢視權限")).toBeVisible();
            await expect(page.locator("main fieldset").locator("button:enabled, input:enabled, select:enabled")).toHaveCount(0);
        }
    };
    // 拔掉 admin 角色現有的寫入權限，補上缺的檢視權限
    const strip = writes.filter(has).reduce<() => Promise<void>>((fn, pair) => {
        const [resource, action] = pair.split(":");
        return () => withoutAdminPermission(resource, action, fn);
    }, check);
    try {
        await withAdminPermissions(reads.filter((pair) => !has(pair)), strip);
    } finally {
        sql("delete from torrents where info_hash = 'readonly'");
        sql("delete from images where storage_key = 'readonly.webp'");
    }
});
