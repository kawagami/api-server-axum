import { memberApi, path } from "@/libs/backend";
import { splitDateRange } from "@/libs/date-range";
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
 * 頁面一次要的三份資料。包成一支是因為寫入後要整份重抓；三支併發送。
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

/** 後端單次最多查幾天（`structs/food_log.rs` 的 `MAX_DAYS_SPAN`） */
const MAX_DAYS_SPAN = 92;

/** 由新到舊；超過後端單次上限就分段查再接起來 */
export async function getFoodLogDays(from: string, to: string): Promise<FoodLogDay[]> {
    const parts = await Promise.all(splitDateRange(from, to, MAX_DAYS_SPAN)
        .map((query) => memberApi.get<FoodLogDay[]>("/member/food_log/days", { query })));
    return parts.flat();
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
