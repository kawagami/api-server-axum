import * as logs from "@/api/logs";
import type { Log } from "@/types";

// 列表與稽核紀錄的讀取在 api/logs.ts；這裡只剩展開單筆軌跡

export async function getLogTrace(requestId: string): Promise<Log[]> {
    return logs.getLogTrace(requestId);
}
