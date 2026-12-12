import "server-only";

import { adminApi, path } from "@/libs/backend";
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

export async function updateAdminVocabWord(id: number, input: UpdateVocabWordInput): Promise<void> {
    await adminApi.send("PUT", path`/admin/vocab/words/${id}`, { json: input });
}
