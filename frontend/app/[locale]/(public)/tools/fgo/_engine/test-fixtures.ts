// 測試用 fixture：buffActions 取自 Atlas `/export/TW/NiceBuffList.ActionList.json`（2026-11-28，只留引擎用到的 action）。
// 只給 *.test.ts 用。

import type { ActiveBuff, BuffSpec, EnemySpec, FuncSpec, GameTables, NpFunc, Svals, UnitSpec } from "./types";

export const TABLES: GameTables = {
    classRelation: {
        saber: { saber: 1000, archer: 500, lancer: 2000, caster: 1000 },
        caster: { saber: 1000, caster: 1000, assassin: 2000 },
    },
    attributeRelation: {
        earth: { human: 1100, sky: 900, earth: 1000 },
        sky: { human: 900, sky: 1000, earth: 1100 },
    },
    classAttackRate: { saber: 1000, caster: 900, lancer: 1050 },
    buffActions: {
        commandAtk: { limit: "normal", plusTypes: ["upCommandatk", "upCommandall"], minusTypes: ["downCommandatk", "downCommandall"], baseParam: 1000, baseValue: 0 },
        commandDef: { limit: "upper", plusTypes: ["upDefencecommandall", "upDefenceCommanddamage"], minusTypes: ["downDefencecommandall", "downDefenceCommanddamage"], baseParam: 1000, baseValue: 0 },
        atk: { limit: "normal", plusTypes: ["upAtk"], minusTypes: ["downAtk"], baseParam: 1000, baseValue: 0 },
        defence: { limit: "lower", plusTypes: ["upDefence"], minusTypes: ["downDefence"], baseParam: 1000, baseValue: 0 },
        defencePierce: { limit: "lower", plusTypes: [], minusTypes: ["downDefence"], baseParam: 1000, baseValue: 0 },
        specialdefence: { limit: "normal", plusTypes: ["upSpecialdefence"], minusTypes: ["downSpecialdefence"], baseParam: 1000, baseValue: 1000 },
        damage: { limit: "upper", plusTypes: ["upDamage"], minusTypes: ["downDamage"], baseParam: 1000, baseValue: 1000 },
        damageIndividuality: { limit: "upper", plusTypes: ["upDamageIndividuality"], minusTypes: ["downDamageIndividuality"], baseParam: 1000, baseValue: 1000 },
        damageIndividualityActiveonly: { limit: "upper", plusTypes: ["upDamageIndividualityActiveonly"], minusTypes: ["downDamageIndividualityActiveonly"], baseParam: 1000, baseValue: 1000 },
        damageDef: { limit: "lower", plusTypes: ["upSelfdamage"], minusTypes: ["downSelfdamage"], baseParam: 1000, baseValue: 1000 },
        npdamage: { limit: "upper", plusTypes: ["upNpdamage"], minusTypes: ["downNpdamage"], baseParam: 1000, baseValue: 1000 },
        damageSpecial: { limit: "upper", plusTypes: ["upDamageSpecial"], minusTypes: [], baseParam: 1000, baseValue: 1000 },
        givenDamage: { limit: "none", plusTypes: ["addDamage"], minusTypes: ["subDamage"], baseParam: 0, baseValue: 0 },
        receiveDamage: { limit: "none", plusTypes: ["addSelfdamage"], minusTypes: ["subSelfdamage"], baseParam: 0, baseValue: 0 },
        commandNpAtk: { limit: "normal", plusTypes: ["upCommandnp", "upCommandall"], minusTypes: ["downCommandnp", "downCommandall"], baseParam: 1000, baseValue: 0 },
        commandNpDef: { limit: "upper", plusTypes: ["upDefencecommandall", "upDefenceCommandnp"], minusTypes: ["downDefencecommandall", "downDefenceCommandnp"], baseParam: 1000, baseValue: 0 },
        dropNp: { limit: "normal", plusTypes: ["upDropnp"], minusTypes: ["downDropnp"], baseParam: 1000, baseValue: 0 },
        chagetd: { limit: "none", plusTypes: ["upChagetd"], minusTypes: [], baseParam: 0, baseValue: 0 },
        turnendNp: { limit: "none", plusTypes: ["regainNp"], minusTypes: ["reduceNp"], baseParam: 0, baseValue: 0 },
    },
};

const DEFAULT_MAX_RATE: Record<string, number> = { upDamage: 10000, upChagetd: 5, regainNp: 0, addDamage: 0 };

export function buffSpec(type: string, opts: Partial<BuffSpec> = {}): BuffSpec {
    return {
        id: 0,
        name: type,
        type,
        traits: [],
        ckSelf: [],
        ckOp: [],
        checkAll: false,
        maxRate: DEFAULT_MAX_RATE[type] ?? 5000,
        ...opts,
    };
}

export function buff(
    type: string,
    value: number,
    opts: Partial<BuffSpec> & { turn?: number; count?: number } = {},
): ActiveBuff {
    const { turn = -1, count = -1, ...spec } = opts;
    return { spec: buffSpec(type, spec), vals: { Value: value }, value, turn, count };
}

export function func(type: string, target: string, buffSpecOrUndefined?: BuffSpec, targetTraits: number[] = [], questTraits: number[] = []): FuncSpec {
    return { id: 0, type, target, targetTraits, questTraits, buff: buffSpecOrUndefined };
}

export function addState(target: string, type: string, vals: Svals, spec: Partial<BuffSpec> = {}) {
    return { func: func("addStateShort", target, buffSpec(type, spec)), vals };
}

/** 寶具函式：同一組 vals 用於 OC1..5，或給 5 組 */
export function npFunc(fn: FuncSpec, vals: Svals | Svals[]): NpFunc {
    return { func: fn, valsByOc: Array.isArray(vals) ? vals : [vals, vals, vals, vals, vals] };
}

export function unit(overrides: Partial<UnitSpec> = {}): UnitSpec {
    return {
        svtId: 1,
        name: "test",
        className: "saber",
        attribute: "earth",
        traits: [],
        atk: 10000,
        skills: [],
        np: {
            id: 1,
            name: "np",
            card: "buster",
            traits: [4002, 4007],
            hits: [100],
            npRate: 86,
            funcs: [npFunc(func("damageNp", "enemyAll"), { Value: 4000 })],
        },
        passives: [],
        notes: [],
        ...overrides,
    };
}

export function enemy(hp: number, overrides: Partial<EnemySpec> = {}): EnemySpec {
    return { name: "e", className: "saber", attribute: "earth", traits: [], hp, tdRate: 1000, ...overrides };
}
