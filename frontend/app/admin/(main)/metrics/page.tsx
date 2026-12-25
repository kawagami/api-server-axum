import type { Metadata } from "@/types";
import { getSystemMetrics } from "@/api/metrics";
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
    // 選區間查操作紀錄要另一個權限，沒有就不啟用（getCurrentAdmin 有 cache，不多打一次 API）
    const canReadAudit = (await getMyPermissions()).includes("audit:read");
    const hours = parseHours((await searchParams).hours);
    const initial = await getSystemMetrics(hours);

    // MetricsView 用 useFilterUrl 把範圍寫回 URL（內含 useSearchParams），照慣例包 Suspense 邊界
    return (
        <Suspense>
            <MetricsView initial={initial} initialHours={hours} canReadAudit={canReadAudit} />
        </Suspense>
    );
}
