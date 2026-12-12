"use server";

import { memberApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { VocabAnswer, VocabAnswerInput, VocabAssist, VocabAssistKind, VocabDaily, VocabLanguage, VocabLeaderboard, VocabLeaderboardPeriod, VocabMe, VocabMistakeSort, VocabMistakesPage, VocabRunMode, VocabStartRun } from "@/types";

export async function getVocabMe(language: VocabLanguage = 'en'): Promise<VocabMe> {
    return memberApi.get("/member/vocab/me", { query: { language } });
}

export interface VocabMistakeQuery {
    language?: VocabLanguage;
    /** 表記 / 讀音 / 釋義模糊搜尋 */
    q?: string;
    sort?: VocabMistakeSort;
    /** 只看未掌握(答錯 > 答對) */
    unmastered?: boolean;
    /** 從 1 起算 */
    page?: number;
    /** 後端上限 200(全站共用的 per_page 上限) */
    per_page?: number;
}

/** 錯題本一頁;後端強制分頁,不要期待一次拿完 */
export async function getVocabMistakes(query: VocabMistakeQuery = {}): Promise<VocabMistakesPage> {
    return memberApi.get("/member/vocab/mistakes", {
        query: {
            language: query.language ?? 'en',
            q: query.q?.trim(),
            sort: query.sort,
            unmastered: query.unmastered || undefined,
            page: query.page,
            per_page: query.per_page,
        },
    });
}

// 訪客也能看榜(端點選擇性驗證);登入時回應多帶自己的名次
export async function getVocabLeaderboard(
    language: VocabLanguage = 'en',
    period: VocabLeaderboardPeriod = 'weekly',
): Promise<VocabLeaderboard> {
    return memberApi.get("/member/vocab/leaderboard", { query: { language, period } });
}

// 一局的寫入由 client 直接呼叫:回 ActionResult 不 throw(見 libs/api-error.ts)

export async function startVocabRun(
    mode: VocabRunMode = 'survival',
    durationMinutes?: number,
    language: VocabLanguage = 'en',
): Promise<ActionResult<VocabStartRun>> {
    return runAction(() => memberApi.post<VocabStartRun>("/member/vocab/runs", {
        json: { mode, duration_minutes: durationMinutes, language },
    }));
}

export async function finishVocabRun(runId: string): Promise<ActionResult<VocabAnswer>> {
    return runAction(() => memberApi.post<VocabAnswer>(path`/member/vocab/runs/${runId}/finish`));
}

export async function answerVocabRun(runId: string, input: VocabAnswerInput): Promise<ActionResult<VocabAnswer>> {
    return runAction(() => memberApi.post<VocabAnswer>(path`/member/vocab/runs/${runId}/answer`, { json: input }));
}

/** 用道具;只有生存 / 限時 / 限時生存可用 */
export async function assistVocabRun(runId: string, kind: VocabAssistKind): Promise<ActionResult<VocabAssist>> {
    return runAction(() => memberApi.post<VocabAssist>(path`/member/vocab/runs/${runId}/assist`, { json: { kind } }));
}

// 訪客也能看今天的每日挑戰榜;登入時多回自己的名次與是否玩過
export async function getVocabDaily(language: VocabLanguage = 'en'): Promise<VocabDaily> {
    return memberApi.get("/member/vocab/daily", { query: { language } });
}
