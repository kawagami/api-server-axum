"use server";

import { memberApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type {
    FoodLogDay,
    FoodLogEntryInput,
    FoodLogStats,
    FoodLogSuggestion,
    FoodLogSummary,
} from "@/types";

export interface FoodLogOverview {
    days: FoodLogDay[];
    suggestions: FoodLogSuggestion[];
    summary: FoodLogSummary;
}

/**
 * 頁面一次要的三份資料。包成一支是因為 client 端寫入後要整份重抓，而 Next 一次只送
 * 一個 Server Action（三支分開呼叫會排隊成三趟），這裡在 server 端併發打後端。
 * `from` / `to` 為 YYYY-MM-DD（台北日），兩端皆含。
 */
export async function getFoodLogOverview(from: string, to: string): Promise<FoodLogOverview> {
    const [days, suggestions, summary] = await Promise.all([
        memberApi.get<FoodLogDay[]>("/member/food_log/days", { query: { from, to } }),
        memberApi.get<FoodLogSuggestion[]>("/member/food_log/suggestions"),
        memberApi.get<FoodLogSummary>("/member/food_log/summary"),
    ]);
    return { days, suggestions, summary };
}

/** 往前翻：只要時間軸，不重抓選項與合計 */
export async function getFoodLogDays(from: string, to: string): Promise<ActionResult<FoodLogDay[]>> {
    return runAction(() => memberApi.get<FoodLogDay[]>("/member/food_log/days", { query: { from, to } }));
}

// 寫入一律順手回整份 overview：client 少一趟 Server Action（它們是排隊送的），
// 合計與「常吃」選項也跟著更新。

export async function postFoodLogEntry(
    input: FoodLogEntryInput,
    range: { from: string; to: string },
): Promise<ActionResult<FoodLogOverview>> {
    return runAction(async () => {
        await memberApi.send("POST", "/member/food_log/entries", { json: input });
        return getFoodLogOverview(range.from, range.to);
    });
}

export async function putFoodLogEntry(
    id: number,
    input: FoodLogEntryInput,
    range: { from: string; to: string },
): Promise<ActionResult<FoodLogOverview>> {
    return runAction(async () => {
        await memberApi.send("PUT", path`/member/food_log/entries/${id}`, { json: input });
        return getFoodLogOverview(range.from, range.to);
    });
}

export async function deleteFoodLogEntry(
    id: number,
    range: { from: string; to: string },
): Promise<ActionResult<FoodLogOverview>> {
    return runAction(async () => {
        await memberApi.send("DELETE", path`/member/food_log/entries/${id}`);
        return getFoodLogOverview(range.from, range.to);
    });
}

/** 空白 = 刪掉當天備註 */
export async function putFoodLogDayNote(
    date: string,
    note: string,
    range: { from: string; to: string },
): Promise<ActionResult<FoodLogOverview>> {
    return runAction(async () => {
        await memberApi.send("PUT", path`/member/food_log/days/${date}`, { json: { note } });
        return getFoodLogOverview(range.from, range.to);
    });
}

/** 統計頁。`days` = 總覽與排行看最近幾天（含今天）；趨勢圖固定 30 天 / 12 個月 */
export async function getFoodLogStats(days: number): Promise<ActionResult<FoodLogStats>> {
    return runAction(() => memberApi.get<FoodLogStats>("/member/food_log/stats", { query: { days } }));
}
