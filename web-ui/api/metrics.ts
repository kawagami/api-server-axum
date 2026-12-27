import { adminApi } from "@/libs/backend";
import type { ContainerMetric, SystemMetric } from "@/types";

// 系統指標：需登入後台帳號的 metric:read 權限；hours 範圍 1~168，預設 24
export async function getSystemMetrics(hours = 24): Promise<SystemMetric[]> {
    return adminApi.get("/admin/metrics", { query: { hours } });
}

// 各容器用量：權限與 hours 範圍同上；資料由 VPS 上的巡檢腳本每 5 分鐘寫入
export async function getContainerMetrics(hours = 24): Promise<ContainerMetric[]> {
    return adminApi.get("/admin/metrics/containers", { query: { hours } });
}
