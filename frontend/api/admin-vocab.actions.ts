"use server";

import * as vocab from "@/api/admin-vocab";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { UpdateVocabWordInput } from "@/types";

export async function getAdminVocabWords(params?: vocab.GetAdminVocabWordsParams): Promise<vocab.AdminVocabWordsResponse> {
    return vocab.getAdminVocabWords(params);
}

/** 回 ActionResult：後端 422 的原因要帶過 Server Action 邊界 */
export async function updateAdminVocabWord(id: number, input: UpdateVocabWordInput): Promise<ActionResult> {
    return runAction(() => vocab.updateAdminVocabWord(id, input));
}
