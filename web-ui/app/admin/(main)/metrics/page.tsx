import type { Metadata } from "@/types";
import { getContainerMetrics, getSystemMetrics } from "@/api/metrics";
import { Suspense } from "react";
import MetricsView from "./metrics-view";
import { parseHours } from "./hours";
import { requirePermission, getMyPermissions } from "@/libs/admin-permissions";

export const metadata: Metadata = {
    title: "系統指標",
    description: "主機 CPU / 記憶體 / 磁碟 / load 時間序列",
};

export default async function MetricsPage({ searchParams }: { searchParams: Promise<{ hours?: string | string[] }> }) {
    await requirePermission("metric:read");
    // 選區間查操作紀錄要另一個權限，沒有就不啟用（同一輪的 /admin/auth/me 會合併）
    const canReadAudit = (await getMyPermissions()).includes("audit:read");
    const hours = parseHours((await searchParams).hours);
    // 容器用量是附加資訊，讀不到不能讓整頁打不開
    const [initial, initialContainers] = await Promise.all([
        getSystemMetrics(hours),
        getContainerMetrics(hours).catch(() => null),
    ]);

    // MetricsView 用 useFilterUrl 把範圍寫回 URL（內含 useSearchParams）
    return (
        <Suspense>
            <MetricsView initial={initial} initialContainers={initialContainers} initialHours={hours} canReadAudit={canReadAudit} />
        </Suspense>
    );
}
