// 荒原拓荒：所有可調數值的單一來源。企劃見 docs/2026-12-06-colony-idle-plan.md（不進版控）。
// 「每小時」的數值在引擎裡除以 TICKS_PER_HOUR 換成每 tick。

// --- 時間 ---
/** 1 tick 的現實時間 */
export const TICK_MS = 5000;
/** 1 tick 的遊戲時間（分鐘） */
export const MINUTES_PER_TICK = 10;
export const TICKS_PER_HOUR = 60 / MINUTES_PER_TICK;
export const TICKS_PER_DAY = 24 * TICKS_PER_HOUR;
/** tick 0 是第 1 天的 06:00，開局大家剛起床 */
export const START_MINUTE = 6 * 60;
/** 離線最多推算 12 小時現實時間 */
export const OFFLINE_CAP_TICKS = (12 * 60 * 60 * 1000) / TICK_MS;
/** 離開超過這麼久回來才顯示「你不在的時候」 */
export const AWAY_SUMMARY_MS = 5 * 60 * 1000;
export const LOG_LIMIT = 200;

// --- 資源 ---
export const RESOURCES = ['rawFood', 'meal', 'wood', 'stone'] as const;
export type ResourceId = (typeof RESOURCES)[number];
export const BASE_CAP = 100;
/** 目標庫存的「不限」：等於做到上限為止（蓋了倉庫自動跟著變大） */
export const TARGET_UNLIMITED = 99999;
export const START_RESOURCES: Record<ResourceId, number> = { rawFood: 30, meal: 0, wood: 40, stone: 0 };

// --- 工作（陣列順序 = 優先度表的欄位順序，同優先度時左邊先做）---
export const WORKS = ['cook', 'build', 'farm', 'wood', 'stone'] as const;
export type WorkId = (typeof WORKS)[number];
/** 每人每小時的基礎產出：cook = 份、build = 工時、其餘 = 資源數 */
export const WORK_RATE: Record<WorkId, number> = { cook: 4, build: 10, farm: 2, wood: 3, stone: 2 };
/** 每塊農田每小時最多產出的生食（所有種田的人共用） */
export const FIELD_RATE = 1.5;
/** 0 = 不做，1 最優先 */
export const PRIORITY_VALUES = [1, 2, 3, 4, 0] as const;
export type Priority = (typeof PRIORITY_VALUES)[number];
export const DEFAULT_PRIORITY: Priority = 3;

// --- 建築 ---
export const BUILDINGS = ['bed', 'field', 'campfire', 'storehouse'] as const;
export type BuildingId = (typeof BUILDINGS)[number];
export interface BuildingDef {
    cost: Partial<Record<ResourceId, number>>;
    /** 需要的工時 */
    work: number;
    /** 最多幾座，沒寫 = 不限 */
    max?: number;
}
export const BUILDING_DEFS: Record<BuildingId, BuildingDef> = {
    bed: { cost: { wood: 15 }, work: 20 },
    field: { cost: { wood: 10 }, work: 15 },
    campfire: { cost: { wood: 25 }, work: 30, max: 1 },
    storehouse: { cost: { wood: 40, stone: 30 }, work: 80 },
};
export const START_BUILDINGS: Record<BuildingId, number> = { bed: 0, field: 2, campfire: 0, storehouse: 0 };
/** 每座倉庫讓每種資源上限 +100 */
export const STOREHOUSE_CAP = 100;
/** 已開工的建築取消時退回的材料比例 */
export const CANCEL_REFUND = 0.5;

// --- 殖民者 ---
export const START_COLONISTS = 3;
export const START_FOOD = 70;
export const START_REST = 100;
export const START_SKILL_MAX = 6;
export const MAX_SKILL = 10;
/** 從 level 升到 level+1 需要的經驗值（工作 1 小時 = 1） */
export const xpToNext = (level: number) => (level + 1) * 8;
/** 技能產出倍率：0 級 ×0.5、10 級 ×1.5 */
export const skillMultiplier = (level: number) => 0.5 + 0.1 * level;

// --- 需求（每小時）---
export const FOOD_DECAY = 4;
export const EAT_BELOW = 35;
/** 夜裡要去睡時飽食低於這個值就先吃一頓（睡 8 小時會掉 32，不吃半夜就歸零） */
export const EAT_BEFORE_SLEEP = 45;
/** 睡著時飽食低於這個值、又有東西吃，就醒來吃一頓再睡（傍晚累倒會一路睡到隔天早上） */
export const WAKE_TO_EAT = 10;
export const MEAL_FOOD = 50;
export const RAW_FOOD = 30;
export const HUNGRY_BELOW = 20;
export const REST_DECAY = 5;
export const REST_BED = 12;
export const REST_FLOOR = 9;
/** 22:00–06:00 睡覺 */
export const SLEEP_FROM = 22 * 60;
export const SLEEP_UNTIL = 6 * 60;
/** 白天精力低於這個值會直接倒下睡，睡到 COLLAPSE_WAKE 才醒 */
export const COLLAPSE_BELOW = 10;
export const COLLAPSE_WAKE = 60;

// --- 心情 ---
export const MOOD_BASE = 50;
export const MOOD_LOW = 20;
export const MOOD_LOW_MULT = 0.8;
export const MOOD_HIGH = 80;
export const MOOD_HIGH_MULT = 1.1;
/** 心情低於這個值時，每小時有 BREAK_CHANCE 機率罷工 BREAK_HOURS 小時 */
export const BREAK_BELOW = 15;
export const BREAK_CHANCE = 0.04;
export const BREAK_HOURS = 8;

/** 有到期時間的想法（記在殖民者身上） */
export const THOUGHTS = {
    ateRaw: { mood: -5, hours: 6 },
    ateMeal: { mood: 4, hours: 6 },
    sleptFloor: { mood: -6, hours: 12 },
    catharsis: { mood: 15, hours: 24 },
    newcomer: { mood: 5, hours: 24 },
} as const;
export type ThoughtId = keyof typeof THOUGHTS;

/** 依目前狀態即時算的想法（不存檔） */
export const HUNGRY_MOOD = -10;
export const STARVING_MOOD = -20;
export const SICK_MOOD = -8;
export const COLD_MOOD = -5;
export const HARVEST_MOOD = 5;

// --- 特質（每人 1–2 個，互斥的不會同時出現）---
export const TRAITS = ['diligent', 'lazy', 'optimist', 'pessimist', 'glutton', 'fastLearner'] as const;
export type TraitId = (typeof TRAITS)[number];
export interface TraitDef {
    /** 產出倍率 */
    output?: number;
    /** 心情常駐加減 */
    mood?: number;
    /** 飽食下降倍率 */
    hunger?: number;
    /** 經驗值倍率 */
    xp?: number;
}
export const TRAIT_DEFS: Record<TraitId, TraitDef> = {
    diligent: { output: 1.15 },
    lazy: { output: 0.85, mood: 5 },
    optimist: { mood: 10 },
    pessimist: { mood: -10 },
    glutton: { hunger: 1.5 },
    fastLearner: { xp: 1.5 },
};
export const TRAIT_CONFLICTS: readonly (readonly [TraitId, TraitId])[] = [['diligent', 'lazy'], ['optimist', 'pessimist']];
/** 擁有第二個特質的機率 */
export const SECOND_TRAIT_CHANCE = 0.5;

// --- 隨機事件（每天 EVENT_HOUR 點抽一次）---
export const MAX_COLONISTS = 8;
export const EVENT_HOUR = 8;
export const EVENT_CHANCE = 0.4;
export const EVENTS = ['wanderer', 'harvest', 'coldSnap', 'sickness'] as const;
export type EventId = (typeof EVENTS)[number];
export const EVENT_WEIGHT: Record<EventId, number> = { wanderer: 2, harvest: 3, coldSnap: 3, sickness: 1 };
/** 持續型事件：期間農田產能倍率 */
export const EFFECTS = ['harvest', 'coldSnap'] as const;
export type EffectId = (typeof EFFECTS)[number];
export const EFFECT_DAYS = 2;
export const EFFECT_FARM: Record<EffectId, number> = { harvest: 1.5, coldSnap: 0.5 };
/** 生病 24–48 小時：照樣吃睡、不能工作 */
export const SICK_HOURS_MIN = 24;
export const SICK_HOURS_MAX = 48;
/** 流浪者加入時的狀態 */
export const WANDERER_FOOD = 50;
export const WANDERER_REST = 70;
