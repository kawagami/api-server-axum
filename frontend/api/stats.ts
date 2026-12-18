import "server-only";

import { adminApi } from "@/libs/backend";
import type { AdminOverview, VisitorStats } from "@/types";

// 儀表板數量：一支回齊，每欄依呼叫者權限各自帶不帶（不要再借列表端點數筆數）
export async function getAdminOverview(): Promise<AdminOverview> {
    return adminApi.get("/admin/stats/overview");
}

// 到訪統計：需登入後台帳號的 stat:read 權限
export async function getVisitorStats(days: number): Promise<VisitorStats> {
    return adminApi.get("/admin/stats/visitors", { query: { days } });
}
