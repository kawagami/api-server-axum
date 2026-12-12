import "server-only";

import { memberApi, path } from "@/libs/backend";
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
        getFoodLogDays(from, to),
        memberApi.get<FoodLogSuggestion[]>("/member/food_log/suggestions"),
        memberApi.get<FoodLogSummary>("/member/food_log/summary"),
    ]);
    return { days, suggestions, summary };
}

export async function getFoodLogDays(from: string, to: string): Promise<FoodLogDay[]> {
    return memberApi.get("/member/food_log/days", { query: { from, to } });
}

export async function postFoodLogEntry(input: FoodLogEntryInput): Promise<void> {
    await memberApi.send("POST", "/member/food_log/entries", { json: input });
}

export async function putFoodLogEntry(id: number, input: FoodLogEntryInput): Promise<void> {
    await memberApi.send("PUT", path`/member/food_log/entries/${id}`, { json: input });
}

export async function deleteFoodLogEntry(id: number): Promise<void> {
    await memberApi.send("DELETE", path`/member/food_log/entries/${id}`);
}

/** 空白 = 刪掉當天備註 */
export async function putFoodLogDayNote(date: string, note: string): Promise<void> {
    await memberApi.send("PUT", path`/member/food_log/days/${date}`, { json: { note } });
}

/** 統計頁。`days` = 總覽與排行看最近幾天（含今天）；趨勢圖固定 30 天 / 12 個月 */
export async function getFoodLogStats(days: number): Promise<FoodLogStats> {
    return memberApi.get("/member/food_log/stats", { query: { days } });
}
