// Atlas 原始資料 → 引擎型別。這裡依使用者設定（等級、技能等級、寶具等級、禮裝滿破）把查表做完，
// 引擎只看到解析後的單一數值。

import type {
    BuffSpec,
    CardType,
    EnemySpec,
    FuncSpec,
    FuncWithVals,
    GameTables,
    MysticCodeSpec,
    NpSpec,
    SkillSpec,
    Svals,
    UnitNote,
    UnitSpec,
} from "../_engine/types";
import type {
    RawBuff,
    RawBuffAction,
    RawEquip,
    RawFunction,
    RawMysticCode,
    RawNoblePhantasm,
    RawQuestPhase,
    RawServant,
    RawSkill,
} from "./types";

/** 附加技能在 Atlas 的 num：101 = 附加 2（魔力裝填）、102 = 附加 3（對職階攻擊適性） */
export const APPEND_NUM = { np: 101, antiClass: 102 } as const;

const CARD_CODES: Record<string, CardType> = { "1": "arts", "2": "buster", "3": "quick", arts: "arts", buster: "buster", quick: "quick" };

export function cardOf(code: string): CardType {
    const card = CARD_CODES[code];
    if (!card) throw new Error(`unknown card type: ${code}`);
    return card;
}

function normalizeBuff(b: RawBuff): BuffSpec {
    return {
        id: b.id,
        name: b.name,
        type: b.type,
        icon: b.icon,
        traits: b.vals.map((t) => t.id),
        ckSelf: b.ckSelfIndv.map((t) => t.id),
        ckOp: b.ckOpIndv.map((t) => t.id),
        checkAll: b.script?.checkIndvType === 1,
        maxRate: b.maxRate,
    };
}

function normalizeFunc(f: RawFunction): FuncSpec {
    return {
        id: f.funcId,
        type: f.funcType,
        target: f.funcTargetType,
        targetTraits: f.functvals.map((t) => t.id),
        buff: f.buffs[0] ? normalizeBuff(f.buffs[0]) : undefined,
    };
}

/** 依等級取 svals（1-based），超出範圍取最後一個 */
function pickLevel<T>(arr: readonly T[] | undefined, level: number): T | undefined {
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.min(Math.max(level, 1), arr.length) - 1];
}

function funcsAtLevel(funcs: readonly RawFunction[], level: number): FuncWithVals[] {
    return funcs.map((f) => ({ func: normalizeFunc(f), vals: (pickLevel(f.svals, level) ?? {}) as Svals }));
}

function skillAtLevel(s: RawSkill, level: number): SkillSpec {
    return {
        id: s.id,
        num: s.num,
        name: s.name,
        icon: s.icon,
        cooldown: pickLevel(s.coolDown, level) ?? 0,
        funcs: funcsAtLevel(s.functions, level),
    };
}

/** 同一個 num 有多個版本（強化前後）時取 priority 最大的；同 priority 取後出現的 */
function latestBy<T extends { priority: number }>(items: readonly T[], key: (x: T) => number): T[] {
    const map = new Map<number, T>();
    for (const x of items) {
        const k = key(x);
        const cur = map.get(k);
        if (!cur || x.priority >= cur.priority) map.set(k, x);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
}

function normalizeNp(np: RawNoblePhantasm, npLevel: number): NpSpec {
    return {
        id: np.id,
        name: np.name,
        card: cardOf(np.card),
        traits: np.individuality.map((t) => t.id),
        hits: np.npDistribution,
        npRate: pickLevel(np.npGain.np, npLevel) ?? 0,
        funcs: np.functions.map((f) => {
            const byOc = [f.svals, f.svals2, f.svals3, f.svals4, f.svals5];
            return {
                func: normalizeFunc(f),
                valsByOc: byOc.map((arr) => (pickLevel(arr ?? f.svals, npLevel) ?? {}) as Svals),
            };
        }),
    };
}

export interface CraftEssenceConfig {
    equip: RawEquip;
    level: number;
    mlb: boolean;
}

export interface UnitConfig {
    level: number;
    npLevel: number;
    skillLevels: [number, number, number];
    /** 附加技能等級，0 = 未開 */
    appendNp: number;
    appendAntiClass: number;
    /** 芙芙 ATK（0..2000） */
    fou: number;
    ce?: CraftEssenceConfig;
}

export function defaultUnitConfig(svt: RawServant): UnitConfig {
    return { level: svt.lvMax, npLevel: 1, skillLevels: [10, 10, 10], appendNp: 0, appendAntiClass: 0, fou: 1000 };
}

export function buildUnit(svt: RawServant, cfg: UnitConfig): UnitSpec {
    const skills = latestBy(svt.skills, (s) => s.num).map((s) => skillAtLevel(s, cfg.skillLevels[s.num - 1] ?? 10));
    const npRaw = [...svt.noblePhantasms].sort((a, b) => a.priority - b.priority).at(-1);
    if (!npRaw) throw new Error(`servant ${svt.id} has no noble phantasm`);

    const passives: FuncWithVals[] = [];
    for (const p of svt.classPassive) passives.push(...funcsAtLevel(p.functions, 1));
    for (const a of svt.appendPassive) {
        const lv = a.num === APPEND_NUM.np ? cfg.appendNp : a.num === APPEND_NUM.antiClass ? cfg.appendAntiClass : 0;
        if (lv > 0) passives.push(...funcsAtLevel(a.skill.functions, lv));
    }

    let ceAtk = 0;
    if (cfg.ce) {
        const { equip, level, mlb } = cfg.ce;
        ceAtk = pickLevel(equip.atkGrowth, level) ?? 0;
        const limit = mlb ? 4 : 0;
        const usable = equip.skills.filter((s) => (s.condLimitCount ?? 0) <= limit);
        for (const s of latestBy(usable, (x) => x.num)) passives.push(...funcsAtLevel(s.functions, 1));
    }

    const notes: UnitNote[] = [];
    if (svt.svtChange && svt.svtChange.length > 0) notes.push("transform");

    return {
        svtId: svt.id,
        name: svt.name,
        face: svt.extraAssets?.faces?.ascension?.["4"] ?? svt.extraAssets?.faces?.ascension?.["1"],
        className: svt.className,
        attribute: svt.attribute,
        traits: svt.traits.map((t) => t.id),
        atk: (pickLevel(svt.atkGrowth, cfg.level) ?? 0) + cfg.fou + ceAtk,
        skills,
        np: normalizeNp(npRaw, cfg.npLevel),
        passives,
        notes,
    };
}

export function buildMysticCode(mc: RawMysticCode, level: number): MysticCodeSpec {
    return { id: mc.id, name: mc.name, skills: mc.skills.map((s) => skillAtLevel(s, level)) };
}

export function buildTables(raw: {
    classRelation: GameTables["classRelation"];
    attributeRelation: GameTables["attributeRelation"];
    classAttackRate: GameTables["classAttackRate"];
    buffActions: Record<string, RawBuffAction>;
}): GameTables {
    const buffActions: GameTables["buffActions"] = Object.fromEntries(
        Object.entries(raw.buffActions).map(([k, a]) => [
            k,
            { limit: a.limit, plusTypes: a.plusTypes, minusTypes: a.minusTypes, baseParam: a.baseParam, baseValue: a.baseValue },
        ]),
    );
    return { classRelation: raw.classRelation, attributeRelation: raw.attributeRelation, classAttackRate: raw.classAttackRate, buffActions };
}

/** 關卡 → 每波敵人（依 deckId 排序，只取正規敵人，不含召喚 / 變身用的備用 deck） */
export function buildWavesFromQuest(q: RawQuestPhase): EnemySpec[][] {
    return [...q.stages]
        .sort((a, b) => a.wave - b.wave)
        .map((stage) =>
            stage.enemies
                .filter((e) => e.deck === "enemy")
                .sort((a, b) => a.deckId - b.deckId)
                .map((e) => ({
                    name: e.svt.name,
                    face: e.svt.face,
                    className: e.svt.className,
                    attribute: e.svt.attribute,
                    traits: e.traits.map((t) => t.id),
                    hp: e.hp,
                    tdRate: e.serverMod.tdRate,
                })),
        );
}
