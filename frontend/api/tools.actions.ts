"use server";

import * as tools from "@/api/tools";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { RosterParams, RosterResponse } from "@/types";

// 簡繁轉換走 app/[locale]/(public)/tools/convert-text/actions.ts（server 端就把錯誤轉成 messageKey）

/** 頁面要依 status 分流 429（限流）/ 422（參數不合法），throw 的話 production 會把 status 剝掉 */
export async function postRoster(params: RosterParams): Promise<ActionResult<RosterResponse>> {
    return runAction(() => tools.postRoster(params));
}
