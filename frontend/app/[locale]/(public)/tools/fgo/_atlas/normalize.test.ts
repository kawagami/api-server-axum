import { describe, expect, it } from "vitest";
import { buildTriggerSkill, buildUnit, collectTriggerIds, defaultUnitConfig, functionListsOf, mergeTables, type UnitConfig } from "./normalize";
import type { GameTables } from "../_engine/types";
import type { RawEquip, RawFunction, RawServant, RawSkill } from "./types";

const levels = (f: (lv: number) => Record<string, number>) => Array.from({ length: 10 }, (_, i) => f(i + 1));

function fn(funcType: string, funcTargetType: string, svals: Record<string, number>[], buffType?: string): RawFunction {
    return {
        funcId: 1,
        funcType,
        funcTargetType,
        functvals: [],
        buffs: buffType ? [{ id: 1, name: buffType, type: buffType, vals: [], ckSelfIndv: [], ckOpIndv: [], maxRate: 5000 }] : [],
        svals,
    };
}

function rawSkill(id: number, num: number, priority: number, functions: RawFunction[], extra: Partial<RawSkill> = {}): RawSkill {
    return { id, num, priority, name: `s${id}`, coolDown: [7, 7, 7, 7, 7, 6, 6, 6, 6, 5], functions, ...extra };
}

// 仿阿爾托莉亞：2 號技能有強化前後兩版、寶具兩版
const svt: RawServant = {
    id: 100100,
    collectionNo: 2,
    name: "阿爾托莉亞",
    type: "normal",
    className: "saber",
    attribute: "earth",
    rarity: 5,
    lvMax: 90,
    traits: [{ id: 100, name: "classSaber" }],
    atkGrowth: Array.from({ length: 120 }, (_, i) => 1000 + i * 100),
    skills: [
        rawSkill(1, 1, 1, [fn("addStateShort", "ptAll", levels((lv) => ({ Value: 100 + lv * 10, Turn: 3, Count: -1 })), "upAtk")]),
        rawSkill(2, 2, 1, [fn("addStateShort", "self", levels(() => ({ Value: 300, Turn: 1, Count: -1 })), "upCommandall")]),
        rawSkill(22, 2, 2, [fn("addStateShort", "self", levels(() => ({ Value: 500, Turn: 1, Count: -1 })), "upCommandall")]),
        rawSkill(3, 3, 1, [fn("gainNp", "self", levels((lv) => ({ Value: 2000 + lv * 100 })))]),
    ],
    classPassive: [rawSkill(90, 1, 1, [fn("addStateShort", "self", [{ Value: 80, Turn: -1, Count: -1 }], "upCommandall")])],
    appendPassive: [
        { num: 101, skill: rawSkill(101, 1, 1, [fn("gainNp", "self", levels((lv) => ({ Value: 1000 + lv * 100 })))]) },
        { num: 102, skill: rawSkill(102, 1, 1, [fn("addStateShort", "self", levels((lv) => ({ Value: 200 + lv * 10, Turn: -1, Count: -1 })), "upAtk")]) },
    ],
    noblePhantasms: [
        {
            id: 1,
            num: 1,
            priority: 1,
            name: "old",
            card: "2",
            individuality: [],
            npDistribution: [100],
            npGain: { np: [86, 86, 86, 86, 86] },
            functions: [],
        },
        {
            id: 2,
            num: 1,
            priority: 2,
            name: "誓約勝利之劍",
            card: "2",
            individuality: [{ id: 4002, name: "cardBuster" }],
            npDistribution: [100],
            npGain: { np: [86, 87, 88, 89, 90] },
            functions: [
                {
                    ...fn("damageNp", "enemyAll", [4000, 5000, 5500, 5750, 6000].map((v) => ({ Value: v }))),
                    svals5: [4000, 5000, 5500, 5750, 6000].map((v) => ({ Value: v + 1 })),
                },
            ],
        },
    ],
};

describe("buildUnit", () => {
    it("取強化後的技能與寶具，依等級查表", () => {
        const cfg: UnitConfig = { ...defaultUnitConfig(svt), npLevel: 3, skillLevels: [10, 10, 1] };
        const u = buildUnit(svt, cfg);
        expect(u.skills.map((s) => s.id)).toEqual([1, 22, 3]);
        expect(u.skills[0].funcs[0].vals.Value).toBe(200);
        expect(u.skills[0].cooldown).toBe(5);
        expect(u.skills[2].funcs[0].vals.Value).toBe(2100);
        expect(u.skills[2].cooldown).toBe(7);
        expect(u.np.name).toBe("誓約勝利之劍");
        expect(u.np.card).toBe("buster");
        expect(u.np.npRate).toBe(88);
        // OC1 用 svals、OC2～4 沒有資料時退回 svals、OC5 用 svals5；都套用寶具等級 3
        expect(u.np.funcs[0].valsByOc.map((v) => v.Value)).toEqual([5500, 5500, 5500, 5500, 5501]);
    });

    it("ATK = 等級 ATK + 芙芙 + 禮裝", () => {
        const equip: RawEquip = {
            id: 9400340,
            collectionNo: 34,
            name: "萬華鏡",
            rarity: 5,
            lvMax: 100,
            atkGrowth: Array.from({ length: 100 }, (_, i) => 500 + i * 15),
            skills: [
                rawSkill(990067, 1, 1, [fn("gainNp", "self", [{ Value: 8000 }])], { condLimitCount: 0 }),
                rawSkill(990068, 1, 2, [fn("gainNp", "self", [{ Value: 10000 }])], { condLimitCount: 4 }),
            ],
        };
        const base = { ...defaultUnitConfig(svt), level: 90, fou: 1000 };
        const mlb = buildUnit(svt, { ...base, ce: { equip, level: 100, mlb: true } });
        expect(mlb.atk).toBe(1000 + 89 * 100 + 1000 + 500 + 99 * 15);
        expect(mlb.passives.at(-1)?.vals.Value).toBe(10000);

        const notMlb = buildUnit(svt, { ...base, ce: { equip, level: 80, mlb: false } });
        expect(notMlb.passives.at(-1)?.vals.Value).toBe(8000);
    });

    it("附加技能 2/3 依等級開啟，0 = 不開", () => {
        expect(buildUnit(svt, defaultUnitConfig(svt)).passives).toHaveLength(1);
        const u = buildUnit(svt, { ...defaultUnitConfig(svt), appendNp: 10, appendAntiClass: 1 });
        expect(u.passives.map((p) => p.vals.Value)).toEqual([80, 2000, 210]);
    });
});

describe("觸發型 buff 與場地條件", () => {
    it("collectTriggerIds：只收觸發型 buff 的 Value，所有等級與 OC 都看", () => {
        const trigger = fn("addStateShort", "self", [{ Value: 900, Value2: 1 }, { Value: 901, Value2: 10 }], "attackAfterFunction");
        const oc = { ...fn("addStateShort", "self", [{ Value: 902 }], "selfturnendFunction"), svals5: [{ Value: 903 }] };
        const plain = fn("addStateShort", "self", [{ Value: 500 }], "upAtk");
        const ignored = fn("addStateShort", "self", [{ Value: 904 }], "commandattackAfterFunction");
        expect([...collectTriggerIds([[trigger, plain], [oc, ignored]])].sort()).toEqual([900, 901, 902, 903]);
    });

    it("buildTriggerSkill 保留每個等級的 svals；funcquestTvals 轉成 questTraits", () => {
        const raw = rawSkill(900, 1, 1, [{ ...fn("gainNp", "ptAll", [{ Value: 500 }, { Value: 1500 }]), funcquestTvals: [{ id: 2038, name: "fieldSunlight" }] }]);
        const t = buildTriggerSkill(raw);
        expect(t.id).toBe(900);
        expect(t.funcs[0].svalsByLevel.map((v) => v.Value)).toEqual([500, 1500]);
        expect(t.funcs[0].func.questTraits).toEqual([2038]);
    });

    it("functionListsOf：從者包含全部技能版本、寶具、被動與附加技能", () => {
        // 4 個技能（含強化前後）＋ 2 寶具 ＋ 1 被動 ＋ 2 附加
        expect(functionListsOf(svt)).toHaveLength(9);
    });
});

describe("mergeTables", () => {
    const action = (baseValue: number) => ({ limit: "normal" as const, plusTypes: [], minusTypes: [], baseParam: 1000, baseValue });
    it("台服優先、日服只補缺的職階與 buff 種類", () => {
        const tw: GameTables = {
            classRelation: { saber: { saber: 1000, lancer: 2000 } },
            attributeRelation: { human: { sky: 1100 } },
            classAttackRate: { saber: 1000 },
            buffActions: { atk: action(0) },
        };
        const jp: GameTables = {
            classRelation: { saber: { saber: 999, beastVII: 2000 }, beastVII: { saber: 1000 } },
            attributeRelation: { human: { sky: 1 } },
            classAttackRate: { saber: 1, beastVII: 1100 },
            buffActions: { atk: action(9), newType: action(5) },
        };
        const m = mergeTables(tw, jp);
        expect(m.classRelation).toEqual({ saber: { saber: 1000, lancer: 2000, beastVII: 2000 }, beastVII: { saber: 1000 } });
        expect(m.attributeRelation.human.sky).toBe(1100);
        expect(m.classAttackRate).toEqual({ saber: 1000, beastVII: 1100 });
        expect(m.buffActions.atk.baseValue).toBe(0);
        expect(m.buffActions.newType.baseValue).toBe(5);
    });
});
