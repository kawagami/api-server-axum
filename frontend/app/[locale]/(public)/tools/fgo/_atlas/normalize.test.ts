import { describe, expect, it } from "vitest";
import { buildUnit, buildWavesFromQuest, defaultUnitConfig, type UnitConfig } from "./normalize";
import type { RawEquip, RawFunction, RawQuestPhase, RawServant, RawSkill } from "./types";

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

describe("buildWavesFromQuest", () => {
    it("依 wave / deckId 排序，略過非 enemy deck", () => {
        const enemy = (deckId: number, deck: string, hp: number) => ({
            deckId,
            deck,
            name: "e",
            hp,
            svt: { name: `e${hp}`, className: "caster", attribute: "earth" },
            traits: [{ id: 101, name: "classCaster" }],
            serverMod: { tdRate: 1200 },
        });
        const q: RawQuestPhase = {
            id: 1,
            phase: 1,
            name: "q",
            stages: [
                { wave: 2, enemies: [enemy(1, "enemy", 30)] },
                { wave: 1, enemies: [enemy(2, "enemy", 20), enemy(1, "enemy", 10), enemy(3, "call", 99)] },
            ],
        };
        const waves = buildWavesFromQuest(q);
        expect(waves.map((w) => w.map((e) => e.hp))).toEqual([[10, 20], [30]]);
        expect(waves[0][0]).toMatchObject({ className: "caster", tdRate: 1200, traits: [101] });
    });
});
