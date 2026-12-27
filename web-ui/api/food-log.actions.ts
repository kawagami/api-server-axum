import * as foodLog from "@/api/food-log";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { FoodLogDay, FoodLogEntryInput, FoodLogStats } from "@/types";

type Range = { from: string; to: string };
type Overview = foodLog.FoodLogOverview;

/** 往前翻：只要時間軸，不重抓選項與合計 */
export async function getFoodLogDays(from: string, to: string): Promise<ActionResult<FoodLogDay[]>> {
    return runAction(() => foodLog.getFoodLogDays(from, to));
}

export async function getFoodLogStats(days: number): Promise<ActionResult<FoodLogStats>> {
    return runAction(() => foodLog.getFoodLogStats(days));
}

export async function getFoodLogOverview(range: Range): Promise<ActionResult<Overview>> {
    return runAction(() => foodLog.getFoodLogOverview(range.from, range.to));
}

/** 寫入一律順手回整份 overview（合計與「常吃」選項才會跟著更新）。`null` = 寫進去了，只是沒重抓到 */
export type Written = Overview | null;

/** 寫入與重抓分開算成敗：重抓失敗也當成寫入失敗的話，使用者會再送一次、變成兩筆 */
async function thenOverview(write: () => Promise<void>, range: Range): Promise<ActionResult<Written>> {
    const written = await runAction(write);
    if (!written.ok) return written;
    const latest = await getFoodLogOverview(range);
    return { ok: true, data: latest.ok ? latest.data : null };
}

export async function postFoodLogEntry(input: FoodLogEntryInput, range: Range): Promise<ActionResult<Written>> {
    return thenOverview(() => foodLog.postFoodLogEntry(input), range);
}

export async function putFoodLogEntry(id: number, input: FoodLogEntryInput, range: Range): Promise<ActionResult<Written>> {
    return thenOverview(() => foodLog.putFoodLogEntry(id, input), range);
}

export async function deleteFoodLogEntry(id: number, range: Range): Promise<ActionResult<Written>> {
    return thenOverview(() => foodLog.deleteFoodLogEntry(id), range);
}

/** 空白 = 刪掉當天備註 */
export async function putFoodLogDayNote(date: string, note: string, range: Range): Promise<ActionResult<Written>> {
    return thenOverview(() => foodLog.putFoodLogDayNote(date, note), range);
}
