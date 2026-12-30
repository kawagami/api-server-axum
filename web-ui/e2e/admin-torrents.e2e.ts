import { dropSockets, expect, loginAdmin, sql, test, trackSockets } from "./fixtures";

test("斷線期間的變動：重連後列表自己更新", async ({ page, context }) => {
    await trackSockets(context);
    await loginAdmin(page, "tester");
    await page.goto("/admin/torrents", { waitUntil: "networkidle" });
    sql("insert into torrents (info_hash, magnet_uri, name, status, created_by) values ('reconnect', 'magnet:?reconnect', '重連測試', 'failed', 'tester')");
    try {
        await expect(page.getByText("重連測試")).toHaveCount(0);
        await dropSockets(page);
        await expect(page.getByText("重連測試").first()).toBeVisible({ timeout: 15_000 });
    } finally {
        sql("delete from torrents where info_hash = 'reconnect'");
    }
});

test("排隊中的任務開始下載：名稱從磁力連結換成真正的名稱", async ({ page }) => {
    sql("insert into torrents (info_hash, magnet_uri, status, error, created_by) values ('rename', 'magnet:?rename', 'pending', '找不到 peers', 'tester')");
    try {
        // 測試環境沒有真的種子，進度推播由這裡代送
        let push: ((message: string) => void) | null = null;
        await page.routeWebSocket(/\/ws/, (ws) => {
            ws.connectToServer();
            push = (message) => ws.send(message);
        });
        await loginAdmin(page, "tester");
        await page.goto("/admin/torrents", { waitUntil: "networkidle" });
        const id = Number(sql("select id from torrents where info_hash = 'rename'"));
        const row = page.getByRole("row").filter({ hasText: "tester" });
        await expect(row.getByText("magnet:?rename")).toBeVisible();

        await expect.poll(() => push !== null).toBe(true);
        push!(JSON.stringify({
            type: "torrent_progress",
            data: { id, name: "真正的名稱", progress: 1.5, progress_bytes: 15, total_bytes: 1000, down_speed: "1.00 MiB/s", peers: 3 },
        }));
        await expect(row.getByText("真正的名稱", { exact: true })).toBeVisible();
        await expect(row.getByText("magnet:?rename")).toHaveCount(0);
        await expect(row.getByText("1.50%")).toBeVisible();
    } finally {
        sql("delete from torrents where info_hash = 'rename'");
    }
});
