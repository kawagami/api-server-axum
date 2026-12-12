"use server";

import { adminApi, publicApi } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { ContactMessage, NewContactMessage, PaginatedResponse } from "@/types";

// 公開端:訪客留言(不需登入;publicApi 的寫入自動轉發訪客 IP 給後端限流)
export async function postContactMessage(input: NewContactMessage): Promise<ContactMessage> {
    return publicApi.post("/messages", { json: input, cache: "no-store" });
}

// 後台:留言分頁列表(需 message:read)。回整包不解包 —— total 要不要用由呼叫端決定
export async function getContactMessages(
    page = 1,
    per_page = 50,
): Promise<PaginatedResponse<ContactMessage>> {
    return adminApi.get("/admin/messages", { query: { page, per_page } });
}

// 後台:刪除留言(需 message:delete;單筆也走這支,傳一個 id)。ids 放 query 讓後端稽核記得到刪了哪幾筆;
// 單次上限 MAX_BATCH_IDS(components/admin/bulk-select.tsx)。回實際刪掉的 id(不存在的略過)。client 直接呼叫 → 回 ActionResult
export async function deleteContactMessages(ids: number[]): Promise<ActionResult<number[]>> {
    // Server Action 的參數是 client 送來的、不可信：只放行正整數
    const safe = ids.filter(id => Number.isSafeInteger(id) && id > 0);
    if (safe.length === 0) return { ok: true, data: [] };
    return runAction(async () => {
        const { deleted } = await adminApi.delete<{ deleted: number[] }>("/admin/messages", {
            query: { ids: safe.join(",") },
        });
        return deleted;
    });
}
