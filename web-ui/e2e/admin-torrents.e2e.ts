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
