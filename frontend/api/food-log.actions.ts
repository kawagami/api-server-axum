"use server";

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

// 寫入一律順手回整份 overview：client 少一趟 Server Action（它們是排隊送的），
// 合計與「常吃」選項也跟著更新。

/** 寫入後重抓 `range` 範圍的 overview */
function thenOverview(write: () => Promise<void>, range: Range): Promise<ActionResult<Overview>> {
    return runAction(async () => {
        await write();
        return foodLog.getFoodLogOverview(range.from, range.to);
    });
}

export async function postFoodLogEntry(input: FoodLogEntryInput, range: Range): Promise<ActionResult<Overview>> {
    return thenOverview(() => foodLog.postFoodLogEntry(input), range);
}

export async function putFoodLogEntry(id: number, input: FoodLogEntryInput, range: Range): Promise<ActionResult<Overview>> {
    return thenOverview(() => foodLog.putFoodLogEntry(id, input), range);
}

export async function deleteFoodLogEntry(id: number, range: Range): Promise<ActionResult<Overview>> {
    return thenOverview(() => foodLog.deleteFoodLogEntry(id), range);
}

/** 空白 = 刪掉當天備註 */
export async function putFoodLogDayNote(date: string, note: string, range: Range): Promise<ActionResult<Overview>> {
    return thenOverview(() => foodLog.putFoodLogDayNote(date, note), range);
}
