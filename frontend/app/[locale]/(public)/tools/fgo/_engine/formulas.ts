// 傷害與 NP 回收公式，照 Atlas fgo-docs（deeper/battle/damage.md、np.md、32-bit-float.md）。
// 遊戲用 32-bit float 計算，用 64-bit 會在取整邊界差 1（docs 的測試案例：766 vs 767），所以每一步都 Math.fround。
// 所有輸入都是 Atlas 整數單位（千分比），buff 類輸入是 buffs.ts actionValue 的結果。

import { ATTACK_RATE, OVERKILL_NP_RATE } from "./constants";

const f = Math.fround;
const permille = (v: number) => f(f(v) / f(1000));

export interface DamageInput {
    atk: number;
    /** 寶具倍率（svals Value），普攻 = 1000 */
    npValue: number;
    /** 首卡加成（NiceCard addAtk），寶具 = 0 */
    firstCardBonus: number;
    /** 卡片係數（NiceCard adjustAtk） */
    cardAdjustAtk: number;
    /** actor.commandAtk − target.commandDef（兩者都含 baseParam，相減即增減量） */
    cardMod: number;
    classAtkRate: number;
    classRelation: number;
    attributeRelation: number;
    /** 900..1099 */
    random: number;
    /** actor.atk − target.defence（或 defencePierce） */
    atkMod: number;
    specialDefMod: number;
    /** damage + damageIndividuality + damageIndividualityActiveonly + target.damageDef */
    powerMod: number;
    npDamageMod: number;
    damageSpecialMod: number;
    /** 特攻倍率（svals Correction），無特攻 = 1000 */
    superEffective: number;
    /** actor.givenDamage */
    dmgPlusAdd: number;
    /** target.receiveDamage */
    selfDmgCutAdd: number;
}

export function calcDamage(i: DamageInput): number {
    let d = f(i.atk);
    d = f(d * permille(i.npValue));
    const cardTerm = f(permille(i.firstCardBonus) + f(permille(i.cardAdjustAtk) * Math.max(f(1 + permille(i.cardMod)), 0)));
    d = f(d * cardTerm);
    d = f(d * permille(i.classAtkRate));
    d = f(d * permille(i.classRelation));
    d = f(d * permille(i.attributeRelation));
    d = f(d * permille(i.random));
    d = f(d * permille(ATTACK_RATE));
    d = f(d * Math.max(f(1 + permille(i.atkMod)), 0));
    d = f(d * Math.max(f(1 - permille(i.specialDefMod)), 0));
    d = f(d * Math.max(f(1 + permille(i.powerMod + i.npDamageMod)), 0.001));
    d = f(d * Math.max(f(1 + permille(i.damageSpecialMod)), 0.001));
    d = f(d * f(1 + f(permille(i.superEffective) - 1)));
    d = d + i.dmgPlusAdd + i.selfDmgCutAdd;
    return Math.floor(Math.max(d, 0));
}

export interface NpGainInput {
    /** 攻擊 NP 率（NP 槽單位，86 = 0.86%） */
    npRate: number;
    /** 首卡加成（NiceCard addTdGauge），寶具 = 0 */
    firstCardBonus: number;
    /** 卡片 NP 係數（NiceCard adjustTdGauge） */
    cardAdjustTd: number;
    /** actor.commandNpAtk − target.commandNpDef */
    cardMod: number;
    /** 敵方 tdRate，1000 = 1.0 */
    enemyRate: number;
    /** actor.dropNp − 1000（NP 獲得量增減） */
    npGainMod: number;
    critical: boolean;
    overkill: boolean;
}

/** 每 hit 的 NP 回收（NP 槽單位） */
export function calcNpGainPerHit(i: NpGainInput): number {
    const cardBonus = f(permille(i.firstCardBonus) + f(permille(i.cardAdjustTd) * Math.max(f(1 + permille(i.cardMod)), 0)));
    let g = f(f(i.npRate) * cardBonus);
    g = f(g * permille(i.enemyRate));
    g = f(g * f(1 + permille(i.npGainMod)));
    if (i.critical) g = f(g * 2);
    const base = Math.floor(g);
    return i.overkill ? Math.floor(f(base * permille(OVERKILL_NP_RATE))) : base;
}

/** 總傷害依 hit 分配：前面各 hit 取整，最後一 hit 補餘數（總和 = 總傷害）。取整細節待實測 */
export function splitHits(total: number, hits: readonly number[]): number[] {
    const out: number[] = [];
    let acc = 0;
    hits.forEach((pct, idx) => {
        const v = idx === hits.length - 1 ? total - acc : Math.floor((total * pct) / 100);
        out.push(v);
        acc += v;
    });
    return out;
}
