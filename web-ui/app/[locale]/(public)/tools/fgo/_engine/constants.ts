// 遊戲常數。來源：Atlas `/export/TW/NiceConstant.json` 與 `NiceCard.json`（2026-11-28 抓取）。
// 這些值多年未變，直接寫死以免每次載入都要多抓兩個檔；若遊戲改版要回頭核對。

import type { CardType } from "./types";

/** ATTACK_RATE = 230 → 0.23 */
export const ATTACK_RATE = 230;
/** ATTACK_RATE_RANDOM_MIN / MAX：亂數 900..1099（MAX 不含） */
export const RANDOM_MIN = 900;
export const RANDOM_MAX = 1100;
/** OVER_KILL_NP_RATE = 1500 → 1.5 */
export const OVERKILL_NP_RATE = 1500;
/** FULL_TD_POINT：NP 100% */
export const FULL_NP = 10000;
/** NP 槽上限 300% */
export const MAX_NP = 30000;
/** Arts chain 每人 +20% NP（CHAINBONUS_ARTS_RATE = 200，單位 0.1%） */
export const ARTS_CHAIN_NP = 2000;
export const MAX_OC = 5;

/** 寶具卡用 NiceCard order 1 的係數（寶具不吃首卡加成） */
export const NP_CARD: Record<CardType, { adjustAtk: number; adjustTdGauge: number }> = {
    arts: { adjustAtk: 1000, adjustTdGauge: 3000 },
    buster: { adjustAtk: 1500, adjustTdGauge: 0 },
    quick: { adjustAtk: 800, adjustTdGauge: 1000 },
};

/** Atlas trait id */
export const TRAIT = {
    cardArts: 4001,
    cardBuster: 4002,
    cardQuick: 4003,
    cardNP: 4007,
} as const;

export const CARD_TRAIT: Record<CardType, number> = {
    arts: TRAIT.cardArts,
    buster: TRAIT.cardBuster,
    quick: TRAIT.cardQuick,
};

/** 引擎會模擬的觸發型 buff（svals Value = 被觸發的 skill id）。正規化層用它找出要另外抓的技能 */
export const TRIGGER_BUFF_TYPES: ReadonlySet<string> = new Set([
    "attackBeforeFunction",
    "attackAfterFunction",
    "attackAfterFunctionMainOnly",
    "selfturnendFunction",
    "delayFunction",
    "entryFunction",
]);
