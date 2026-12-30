import { adminApi, path } from "@/libs/backend";
import type { Log, LogLevel, AuditLog, AuditActorType, HttpMethod, PaginatedResponse } from "@/types";

export interface GetLogsParams {
    level?: LogLevel;
    /** message 與 fields 一起模糊比對 —— 錯誤細節在 fields.self，只搜 message 找不到 */
    q?: string;
    page?: number;
    per_page?: number;
}

/** `GET /admin/logs` 回 `{ data, total }` */
export async function getLogs({
    level,
    q,
    page = 1,
    per_page = 100,
}: GetLogsParams = {}): Promise<PaginatedResponse<Log>> {
    return adminApi.get("/admin/logs", { query: { level, q, page, per_page } });
}

/**
 * `GET /admin/logs/request/{request_id}` —— 單一請求的完整軌跡。
 *
 * 回的是**裸陣列**且**時間正序**（與列表的新到舊刻意相反，上限 500 筆，後端刻意不分頁）。
 * 一個 5xx 通常是 3 筆同 request_id：來源處的 error ＋ errors.rs 的統一那筆 ＋
 * tower_http 的 `response failed`。
 */
export async function getLogTrace(requestId: string): Promise<Log[]> {
    return adminApi.get(path`/admin/logs/request/${requestId}`);
}

export interface GetAuditLogsParams {
    actor?: string;
    method?: HttpMethod | '';
    path?: string;
    from?: string;
    to?: string;
    /** 不給 = admin + member 都列 */
    actor_type?: AuditActorType | '';
    /** 只列寫入：排除 GET / HEAD 與後台自動的 token 續期 */
    writes_only?: boolean;
    page?: number;
    per_page?: number;
}

/** `GET /admin/audit_logs` 回 `{ data, total }`（與 `/logs` 同形） */
export async function getAuditLogs({
    actor,
    method,
    path,
    from,
    to,
    actor_type,
    writes_only,
    page = 1,
    per_page = 100,
}: GetAuditLogsParams = {}): Promise<PaginatedResponse<AuditLog>> {
    return adminApi.get("/admin/audit_logs", {
        query: { actor, method, path, actor_type, writes_only, from, to, page, per_page },
    });
}
