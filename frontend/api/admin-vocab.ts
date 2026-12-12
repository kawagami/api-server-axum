"use server";

import { adminApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { AdminVocabWord, PaginatedResponse, UpdateVocabWordInput } from "@/types";

export interface GetAdminVocabWordsParams {
    language?: string;
    difficulty?: number;
    enabled?: boolean;
    q?: string;
    sort?: string; // 'wrong' = 錯最多優先
    page?: number;
    per_page?: number;
}

export type AdminVocabWordsResponse = PaginatedResponse<AdminVocabWord>;

export async function getAdminVocabWords({
    language,
    difficulty,
    enabled,
    q,
    sort,
    page = 1,
    per_page = 50,
}: GetAdminVocabWordsParams = {}): Promise<AdminVocabWordsResponse> {
    return adminApi.get("/admin/vocab/words", {
        query: { language, difficulty, enabled, q, sort, page, per_page },
    });
}

/** client 直接呼叫 → 回 ActionResult（後端 422 的原因要帶過 Server Action 邊界） */
export async function updateAdminVocabWord(id: number, input: UpdateVocabWordInput): Promise<ActionResult> {
    return runAction(() => adminApi.send("PUT", path`/admin/vocab/words/${id}`, { json: input }));
}
