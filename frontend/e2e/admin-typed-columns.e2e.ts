import { adminEndpoint, expect, loginAdmin, loginMember, sql, test } from "./fixtures";

// 後端把這些欄位讀成 enum / 具名 struct（structs/{logs,torrents,gov_tenders,audit_logs,vocab}.rs）。
// 欄位型別（varchar / text / jsonb）或列舉值對不上時整支查詢 500，而後端單元測試不連 PG、抓不到。
const cleanup = () =>
    sql(`delete from logs where target = 'e2e-typed';
         delete from torrents where created_by = 'e2e-typed';
         delete from gov_tenders where keyword = 'e2e-typed';
         delete from vocab_runs where correct_count = 7654;
         delete from member_oauth where provider_id like 'e2e-typed-%'`);

test.beforeEach(cleanup);
test.afterEach(cleanup);

test("logs.level：三種等級都讀得回來", async ({ page }) => {
    sql(`insert into logs (level, message, target, fields) values
         ('INFO', 'e2e-typed-row', 'e2e-typed', '{"a":1}'), ('WARN', 'e2e-typed-row', 'e2e-typed', null), ('ERROR', 'e2e-typed-row', 'e2e-typed', null)`);
    await loginAdmin(page, "tester");
    const res = await page.request.get(adminEndpoint("logs?q=e2e-typed-row"));
    expect(res.status()).toBe(200);
    const { data } = await res.json();
    expect(data.map((l: { level: string }) => l.level).sort()).toEqual(["ERROR", "INFO", "WARN"]);
});

test("torrents：狀態與檔案清單（含 NULL）", async ({ page }) => {
    // pending / downloading 會被後端撿去真的下載，所以只放兩種結束狀態
    sql(`insert into torrents (info_hash, magnet_uri, name, status, files, created_by) values
         ('e2e1', 'x', 'a', 'completed', '[{"index":0,"path":"a.mp4","size":5}]', 'e2e-typed'),
         ('e2e2', 'x', 'b', 'failed', null, 'e2e-typed')`);
    await loginAdmin(page, "tester");
    const res = await page.request.get(adminEndpoint("torrents"));
    expect(res.status()).toBe(200);
    const rows = (await res.json()).data.filter((t: { created_by: string }) => t.created_by === "e2e-typed");
    const byHash = Object.fromEntries(rows.map((t: { info_hash: string }) => [t.info_hash, t]));
    expect(byHash.e2e1).toMatchObject({ status: "completed", files: [{ index: 0, path: "a.mp4", size: 5 }] });
    expect(byHash.e2e2).toMatchObject({ status: "failed", files: null });
});

test("gov_tenders.companies：廠商陣列照樣顯示", async ({ page }) => {
    sql(`insert into gov_tenders (filename, date, tender_type, title, unit_id, unit_name, job_number, companies, keyword, detail_url)
         values ('e2e-typed', current_date, '決標', '測試標案', '1', '機關', 'J1', '["甲公司","乙公司"]', 'e2e-typed', 'https://example.com')`);
    await loginAdmin(page, "tester");
    await page.goto("/admin/gov_tenders");
    await expect(page.locator("main")).toContainText("甲公司");
    await expect(page.locator("main")).toContainText("乙公司");
});

test("admin_audit_logs.actor_type：登入後的操作記成 admin", async ({ page }) => {
    await loginAdmin(page, "tester");
    await page.goto("/admin/roles");
    // 稽核是批次寫入，等它落 DB
    await expect
        .poll(async () => {
            const res = await page.request.get(adminEndpoint("audit-logs?actor_type=admin"));
            expect(res.status()).toBe(200);
            return (await res.json()).data.some((l: { actor_type: string }) => l.actor_type === "admin");
        }, { timeout: 15_000 })
        .toBe(true);
});

test("vocab_runs.mode：會員的最佳紀錄", async ({ page, context }) => {
    sql(`insert into vocab_runs (id, member_id, answered_count, correct_count, max_combo, exp_gained, started_at, mode)
         select gen_random_uuid(), id, 7654, 7654, 9, 0, now(), 'timed_survival' from members where name = '會員甲'`);
    await loginMember(context);
    await page.goto("/zh-TW/vocab");
    await expect(page.locator("main")).toContainText("7654");
});

test("member_oauth.provider：三種登入方式", async ({ page }) => {
    const id = sql("select id from members where name = '會員甲'");
    sql(`insert into member_oauth (member_id, provider, provider_id)
         select ${id}, p, 'e2e-typed-' || p from unnest(array['google', 'github', 'line']) p`);
    await loginAdmin(page, "tester");
    await page.goto(`/admin/members/${id}`);
    for (const name of ["google", "github", "line"]) {
        await expect(page.locator("main").getByText(name, { exact: true })).toBeVisible();
    }
});
