"use server";

import * as vocab from "@/api/vocab";
import { runAction, type ActionResult } from "@/libs/api-error";
import type {
    VocabAnswer, VocabAnswerInput, VocabAssist, VocabAssistKind, VocabLanguage, VocabLeaderboard,
    VocabLeaderboardPeriod, VocabMe, VocabMistakesPage, VocabRunMode, VocabStartRun,
} from "@/types";

// 讀取：切語言 / 換榜單期間 / 錯題本搜尋時由 client 重抓（每日挑戰榜走 app/api/vocab/daily Route Handler）

export async function getVocabMe(language?: VocabLanguage): Promise<VocabMe> {
    return vocab.getVocabMe(language);
}

export async function getVocabMistakes(query?: vocab.VocabMistakeQuery): Promise<VocabMistakesPage> {
    return vocab.getVocabMistakes(query);
}

export async function getVocabLeaderboard(language?: VocabLanguage, period?: VocabLeaderboardPeriod): Promise<VocabLeaderboard> {
    return vocab.getVocabLeaderboard(language, period);
}

// 一局的寫入:回 ActionResult 不 throw(見 libs/api-error.ts)

export async function startVocabRun(mode?: VocabRunMode, durationMinutes?: number, language?: VocabLanguage): Promise<ActionResult<VocabStartRun>> {
    return runAction(() => vocab.startVocabRun(mode, durationMinutes, language));
}

export async function finishVocabRun(runId: string): Promise<ActionResult<VocabAnswer>> {
    return runAction(() => vocab.finishVocabRun(runId));
}

export async function answerVocabRun(runId: string, input: VocabAnswerInput): Promise<ActionResult<VocabAnswer>> {
    return runAction(() => vocab.answerVocabRun(runId, input));
}

export async function assistVocabRun(runId: string, kind: VocabAssistKind): Promise<ActionResult<VocabAssist>> {
    return runAction(() => vocab.assistVocabRun(runId, kind));
}
