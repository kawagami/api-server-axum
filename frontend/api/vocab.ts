"use server";

import memberRequest from "@/libs/memberRequest";
import type { VocabAnswer, VocabAnswerInput, VocabAssist, VocabAssistKind, VocabDaily, VocabLanguage, VocabLeaderboard, VocabLeaderboardPeriod, VocabMe, VocabMistakeSort, VocabMistakesPage, VocabRunMode, VocabStartRun } from "@/types";

export async function getVocabMe(language: VocabLanguage = 'en'): Promise<VocabMe> {
    return memberRequest<VocabMe>({
        url: `${process.env.API_URL}/member/vocab/me?language=${language}`,
    });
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
    const params = new URLSearchParams({ language: query.language ?? 'en' });
    if (query.q?.trim()) params.set('q', query.q.trim());
    if (query.sort) params.set('sort', query.sort);
    if (query.unmastered) params.set('unmastered', 'true');
    if (query.page != null) params.set('page', String(query.page));
    if (query.per_page != null) params.set('per_page', String(query.per_page));
    return memberRequest<VocabMistakesPage>({
        url: `${process.env.API_URL}/member/vocab/mistakes?${params}`,
    });
}

// 訪客也能看榜(端點選擇性驗證);登入時回應多帶自己的名次
export async function getVocabLeaderboard(
    language: VocabLanguage = 'en',
    period: VocabLeaderboardPeriod = 'weekly',
): Promise<VocabLeaderboard> {
    return memberRequest<VocabLeaderboard>({
        url: `${process.env.API_URL}/member/vocab/leaderboard?language=${language}&period=${period}`,
    });
}

export async function startVocabRun(
    mode: VocabRunMode = 'survival',
    durationMinutes?: number,
    language: VocabLanguage = 'en',
): Promise<VocabStartRun> {
    return memberRequest<VocabStartRun>({
        url: `${process.env.API_URL}/member/vocab/runs`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, duration_minutes: durationMinutes, language }),
    });
}

export async function finishVocabRun(runId: string): Promise<VocabAnswer> {
    return memberRequest<VocabAnswer>({
        url: `${process.env.API_URL}/member/vocab/runs/${runId}/finish`,
        method: 'POST',
    });
}

export async function answerVocabRun(runId: string, input: VocabAnswerInput): Promise<VocabAnswer> {
    return memberRequest<VocabAnswer>({
        url: `${process.env.API_URL}/member/vocab/runs/${runId}/answer`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
    });
}

/** 用道具;只有生存 / 限時 / 限時生存可用 */
export async function assistVocabRun(runId: string, kind: VocabAssistKind): Promise<VocabAssist> {
    return memberRequest<VocabAssist>({
        url: `${process.env.API_URL}/member/vocab/runs/${runId}/assist`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind }),
    });
}

// 訪客也能看今天的每日挑戰榜;登入時多回自己的名次與是否玩過
export async function getVocabDaily(language: VocabLanguage = 'en'): Promise<VocabDaily> {
    return memberRequest<VocabDaily>({
        url: `${process.env.API_URL}/member/vocab/daily?language=${language}`,
    });
}
