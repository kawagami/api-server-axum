// buff 加總：照 Atlas fgo-docs deeper/battle/buff.md 的演算法，以 NiceBuffList.ActionList 資料驅動，
// 不在程式裡列舉 buff type —— 哪些 buff 算進哪個計算項全由 tables.buffActions 決定。

import type { ActiveBuff, GameTables, Svals } from "./types";

export function sval(vals: Svals, key: string): number | undefined {
    const v = vals[key];
    return typeof v === "number" ? v : undefined;
}

export interface TraitContext {
    /** buff 持有者側的 trait（含持有者身上 buff 的 trait、攻擊卡的 trait） */
    self: readonly number[];
    /** 對手側的 trait */
    op: readonly number[];
}

function traitsMatch(required: readonly number[], have: readonly number[], all: boolean): boolean {
    if (required.length === 0) return true;
    return all ? required.every((t) => have.includes(t)) : required.some((t) => have.includes(t));
}

export function buffApplies(buff: ActiveBuff, ctx: TraitContext): boolean {
    const { ckSelf, ckOp, checkAll, selfIndiv } = buff.spec;
    if (selfIndiv !== undefined && !ctx.self.includes(selfIndiv)) return false;
    return traitsMatch(ckSelf, ctx.self, checkAll) && traitsMatch(ckOp, ctx.op, checkAll);
}

/**
 * buffRate（例：奧伯隆 S3「寶具威力提升促進」）：同一持有者身上、帶有 rateUp 任一 trait 的 buff 效果量 ×(1 + Σ Value/1000)。
 * actionValue 裡唯一指名的 buff type —— 它不屬於任何 action，而是改寫其他 buff 的效果量。
 */
function rateBoost(buff: ActiveBuff, buffs: readonly ActiveBuff[], ctx: TraitContext): number {
    let boost = 0;
    for (const r of buffs) {
        if (r.spec.type !== "buffRate" || !r.spec.rateUp?.some((t) => buff.spec.traits.includes(t))) continue;
        if (buffApplies(r, ctx)) boost += r.value;
    }
    return boost;
}

export interface ActionResult {
    value: number;
    /** 有貢獻的 buff（用來扣次數） */
    used: ActiveBuff[];
}

/**
 * 計算一個 buff action 的值。
 * num = baseParam + Σplus − Σminus；normal/lower 下限 0；減 baseValue；normal/upper 套最後一個符合 buff 的 maxRate。
 * 找不到 action 時回傳 0（呼叫端的公式都把 0 當「無加成」處理過）。
 */
export function actionValue(
    tables: GameTables,
    action: string,
    buffs: readonly ActiveBuff[],
    ctx: TraitContext,
): ActionResult {
    const a = tables.buffActions[action];
    if (!a) return { value: 0, used: [] };
    let num = a.baseParam;
    let maxRate = 0;
    const used: ActiveBuff[] = [];
    for (const b of buffs) {
        const plus = a.plusTypes.includes(b.spec.type);
        const minus = !plus && a.minusTypes.includes(b.spec.type);
        if (!plus && !minus) continue;
        if (!buffApplies(b, ctx)) continue;
        const value = (b.value * (1000 + rateBoost(b, buffs, ctx))) / 1000;
        num += plus ? value : -value;
        maxRate = b.spec.maxRate;
        used.push(b);
    }
    if ((a.limit === "normal" || a.limit === "lower") && num < 0) num = 0;
    num -= a.baseValue;
    if ((a.limit === "normal" || a.limit === "upper") && maxRate > 0 && num > maxRate) num = maxRate;
    return { value: num, used };
}

/**
 * 角色的有效 trait：本身 trait ＋ 身上 buff 的 trait（「對中毒狀態的敵人」這類條件靠它）
 * ＋ addIndividuality buff 賦予的 trait（svals Value 就是 trait id）
 */
export function effectiveTraits(base: readonly number[], buffs: readonly ActiveBuff[], extra: readonly number[] = []): number[] {
    const out = new Set<number>(base);
    for (const b of buffs) {
        for (const t of b.spec.traits) out.add(t);
        if (b.spec.type === "addIndividuality" && b.value > 0) out.add(b.value);
    }
    for (const t of extra) out.add(t);
    return [...out];
}

/** 扣次數：每個 buff 一次攻擊只扣一次；次數歸零的移除 */
export function consumeCounts(buffs: ActiveBuff[], used: Iterable<ActiveBuff>): ActiveBuff[] {
    const set = new Set(used);
    for (const b of set) if (b.count > 0) b.count -= 1;
    return buffs.filter((b) => !(set.has(b) && b.count === 0));
}

/** 回合結束：回合數 -1，歸零移除；-1 為永久 */
export function tickTurns(buffs: ActiveBuff[]): ActiveBuff[] {
    for (const b of buffs) if (b.turn > 0) b.turn -= 1;
    return buffs.filter((b) => b.turn !== 0);
}
