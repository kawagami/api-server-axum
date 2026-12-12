import "server-only";

import { adminApi } from "@/libs/backend";
import type { VisitorStats } from "@/types";

// 到訪統計：需登入後台帳號的 stat:read 權限
export async function getVisitorStats(days: number): Promise<VisitorStats> {
    return adminApi.get("/admin/stats/visitors", { query: { days } });
}
