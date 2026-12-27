import { expect, loginAdmin, sql, test } from "./fixtures";

// 寫入者是 VPS 上的 deploy/scripts/patrol.py，這裡直接塞兩個容器、三個時間點
test("指標頁：容器用量表與選容器", async ({ page }) => {
    sql(`DELETE FROM container_metrics;
         INSERT INTO container_metrics (name, cpu_pct, mem_mb, mem_limit_mb, swap_mb, io_read_mb, io_write_mb, restart_count, created_at)
         SELECT n, 1.5, m, 320, 4, 2048, 0.5, 3, now() - make_interval(mins => i * 5)
         FROM (VALUES ('backend', 24), ('web-server', 160)) AS c(n, m), generate_series(0, 2) AS i;`);
    await loginAdmin(page, "tester");
    await page.goto("/admin/metrics");

    const row = (name: string) => page.getByRole("row", { name: new RegExp(`^${name}`) });
    await expect(row("web-server")).toContainText("160／320 MB（50%）");
    await expect(row("backend")).toContainText("2.0 GB／0.5 MB");
    // 預設選用最多記憶體的
    await expect(page.getByRole("img", { name: "web-server 記憶體趨勢" })).toBeVisible();

    await row("backend").getByRole("button").click();
    await expect(page.getByRole("img", { name: "backend 記憶體趨勢" })).toBeVisible();
    await expect(page.getByRole("img", { name: "web-server 記憶體趨勢" })).toHaveCount(0);
});
