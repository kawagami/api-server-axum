// 排班工具 `/roster` 的請求／回應（後端 `structs/roster.rs`）

/** 後端收的是 enum，打錯字會回 422，型別在這裡就要擋住。下拉選單的順序在 `libs/roster.ts` 的 `ROSTER_RULES` */
export type RosterRule = "fairness" | "morning_heavy" | "night_heavy";

/** 後端 `RosterWarning` 的機器碼（後端刻意不回文案，i18n 在前端） */
export type RosterWarning = "understaffed" | "shift_uncovered" | "night_to_morning" | "max_consecutive_exceeded";

/** `morning_slots` / `night_slots` 兩者必須同時給或同時省略（後端驗證） */
export interface RosterParams {
    names: string[];
    days: number;
    rule: RosterRule;
    morning_slots?: number;
    night_slots?: number;
    max_consecutive?: number;
}

export interface RosterEntry {
    id: number;
    name: string;
    shifts: string[];
}

export interface RosterPlan {
    morning_slots: number;
    night_slots: number;
    rest_slots: number;
    max_consecutive: number;
}

/** 不要宣告成 `unknown[]` 讓呼叫端 cast —— 那等於契約沒對齊 */
export interface RosterResponse {
    status: string;
    data: RosterEntry[];
    plan: RosterPlan;
    warnings: RosterWarning[];
}
