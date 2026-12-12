"use server";

import * as logs from "@/api/logs";
import type { Log } from "@/types";

// 列表與稽核紀錄的讀取走 Route Handler（app/api/admin/{logs,audit-logs}，會被輪詢）；這裡只剩展開單筆軌跡

export async function getLogTrace(requestId: string): Promise<Log[]> {
    return logs.getLogTrace(requestId);
}
