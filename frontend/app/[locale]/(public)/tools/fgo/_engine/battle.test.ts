import { describe, expect, it } from "vitest";
import { analyzeTurn } from "./analyze";
import { initBattle, simulateTurn } from "./battle";
import { TRAIT } from "./constants";
import { addState, buff, enemy, func, npFunc, TABLES, unit } from "./test-fixtures";
import type { BattleSetup, SkillSpec, UnitSpec } from "./types";

function setup(party: UnitSpec[], waves = [[enemy(10000)]]): BattleSetup {
    return { party, waves, tables: TABLES };
}

function skill(funcs: SkillSpec["funcs"], cooldown = 5): SkillSpec {
    return { id: 1, num: 1, name: "s", cooldown, funcs };
}

const gainNp = (target: string, value: number) => ({ func: func("gainNp", target), vals: { Value: value } });

describe("initBattle", () => {
    it("開場套用被動：禮裝 NP 50%、職階被動 Buster +10%", () => {
        const u = unit({ passives: [gainNp("self", 5000), addState("self", "upCommandall", { Value: 100, Turn: -1, Count: -1 }, { ckSelf: [TRAIT.cardBuster] })] });
        const { state } = initBattle(setup([u]));
        expect(state.party[0].np).toBe(5000);
        expect(state.party[0].buffs).toHaveLength(1);
    });

    it("一波超過 3 隻敵人時警告並只取前 3 隻", () => {
        const { state, warnings } = initBattle(setup([unit()], [[enemy(1), enemy(2), enemy(3), enemy(4)]]));
        expect(state.enemies).toHaveLength(3);
        expect(warnings).toContainEqual({ code: "waveOverflow", wave: 0, count: 4 });
    });
});

describe("simulateTurn", () => {
    it("NP 不足時不放寶具", () => {
        const s = setup([unit()]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [], nps: [0] });
        expect(report.nps).toHaveLength(0);
        expect(report.warnings).toContainEqual({ code: "npNotReady", unit: 0 });
    });

    it("Buster 全體寶具：傷害與擊殺、換下一波", () => {
        // 10000 × 4 × 1.5 × 0.23 × 0.9 = 12420
        const s = setup([unit({ passives: [gainNp("self", 10000)] })], [[enemy(12420), enemy(12421)], [enemy(1)]]);
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [], nps: [0] }, 900);
        expect(report.nps[0].targets.map((t) => [t.damage, t.killed])).toEqual([
            [12420, true],
            [12420, false],
        ]);
        expect(report.waveCleared).toBe(false);
        expect(next.wave).toBe(0);
        expect(next.party[0].np).toBe(0);
    });

    it("技能 buff 套用、冷卻、回合結束遞減", () => {
        const u = unit({
            passives: [gainNp("self", 10000)],
            skills: [skill([addState("ptAll", "upCommandall", { Value: 500, Turn: 1, Count: -1 }, { ckSelf: [TRAIT.cardBuster] })], 7)],
        });
        const s = setup([u], [[enemy(100000)], [enemy(1)]]);
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [0] }, 1000);
        // 13800 × 1.5 = 20700
        expect(report.nps[0].targets[0].damage).toBe(20700);
        expect(next.party[0].cooldowns[0]).toBe(6);
        expect(next.party[0].buffs).toHaveLength(0);

        const again = simulateTurn(s, next, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [] });
        expect(again.report.warnings).toContainEqual({ code: "skillOnCooldown", unit: 0, skill: 0 });
    });

    it("Arts 寶具 NP 回收含 overkill，敵方 tdRate 生效", () => {
        const artsNp = {
            ...unit().np,
            card: "arts" as const,
            traits: [4001, 4007],
            hits: [50, 50],
            funcs: [npFunc(func("damageNp", "enemyAll"), { Value: 9000 })],
        };
        // 傷害 = 10000 × 9 × 1.0 × 0.23 × 0.9 = 18630；每 hit 9315
        const u = unit({ np: artsNp, passives: [gainNp("self", 10000)] });
        const s = setup([u], [[enemy(9000, { tdRate: 1200 })], [enemy(1)]]);
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [], nps: [0] }, 900);
        // 每 hit 基礎 floor(86 × 3 × 1.2) = 309；第 1 hit 就擊殺 → 兩 hit 都 overkill：floor(309 × 1.5) = 463
        expect(report.nps[0].refund).toBe(926);
        expect(report.waveCleared).toBe(true);
        expect(next.wave).toBe(1);
        expect(next.party[0].np).toBe(926);
    });

    it("寶具連鎖 OC：第 2 發 +1", () => {
        const ocNp = {
            ...unit().np,
            funcs: [
                npFunc(func("damageNp", "enemyAll"), { Value: 4000 }),
                npFunc(func("gainNp", "self"), [{ Value: 100 }, { Value: 200 }, { Value: 300 }, { Value: 400 }, { Value: 500 }]),
            ],
        };
        const u = unit({ np: ocNp, passives: [gainNp("self", 10000)] });
        const s = setup([u, u], [[enemy(10_000_000)]]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [], nps: [0, 1] });
        expect(report.nps.map((n) => n.oc)).toEqual([1, 2]);
        expect(report.npAfter).toEqual([100, 200]);
    });

    it("3 發 Arts 寶具 → Arts chain 每人 +20%", () => {
        const artsNp = { ...unit().np, card: "arts" as const, npRate: 0, funcs: [npFunc(func("damageNp", "enemyAll"), { Value: 100 })] };
        const u = unit({ np: artsNp, passives: [gainNp("self", 10000)] });
        const s = setup([u, u, u], [[enemy(10_000_000)]]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [], nps: [0, 1, 2] });
        expect(report.npAfter).toEqual([2000, 2000, 2000]);
    });

    it("第一發清場後，後面的寶具取消並退回 NP", () => {
        const u = unit({ passives: [gainNp("self", 12000)] });
        const s = setup([u, u], [[enemy(100)], [enemy(100)]]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [], nps: [0, 1] });
        expect(report.nps).toHaveLength(1);
        expect(report.warnings).toContainEqual({ code: "npCancelled", unit: 1 });
        expect(report.npAfter[1]).toBe(12000);
    });

    it("次數型 buff：全體寶具打完所有敵人才扣一次", () => {
        const u = unit({ passives: [gainNp("self", 10000), addState("self", "upNpdamage", { Value: 1000, Turn: -1, Count: 1 })] });
        const s = setup([u], [[enemy(10_000_000), enemy(10_000_000)]]);
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [], nps: [0] }, 1000);
        expect(report.nps[0].targets.map((t) => t.damage)).toEqual([27600, 27600]);
        expect(next.party[0].buffs).toHaveLength(0);
    });

    it("特攻寶具與特攻 buff 只對符合 trait 的敵人生效", () => {
        const dragon = 2002;
        const np = { ...unit().np, funcs: [npFunc(func("damageNpIndividual", "enemyAll"), { Value: 4000, Target: dragon, Correction: 1500 })] };
        const u = unit({ np, passives: [gainNp("self", 10000), addState("self", "upDamage", { Value: 500, Turn: -1, Count: -1 }, { ckOp: [dragon] })] });
        const s = setup([u], [[enemy(10_000_000, { traits: [dragon] }), enemy(10_000_000)]]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [], nps: [0] }, 1000);
        // 龍：13800 × 1.5（威力）× 1.5（特攻）= 31050
        expect(report.nps[0].targets.map((t) => t.damage)).toEqual([31050, 13800]);
    });

    it("addIndividuality 賦予的特性可觸發特攻；pierceDefence 無視防禦提升", () => {
        const mark = 304;
        const np = { ...unit().np, funcs: [npFunc(func("damageNpIndividual", "enemyAll"), { Value: 4000, Target: mark, Correction: 2000 })] };
        const u = unit({
            np,
            passives: [gainNp("self", 10000), addState("self", "pierceDefence", { Turn: 1, Count: -1 })],
            skills: [skill([addState("enemy", "addIndividuality", { Value: mark, Turn: 3, Count: -1 })])],
        });
        const s = setup([u], [[enemy(10_000_000), enemy(10_000_000)]]);
        const { state } = initBattle(s);
        state.enemies[0].buffs.push(buff("upDefence", 500));
        const { report } = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0, enemy: 0 }], nps: [0] }, 1000);
        expect(report.nps[0].targets.map((t) => t.damage)).toEqual([27600, 13800]);
        expect(report.warnings.filter((w) => w.code === "unsupportedBuff")).toEqual([]);
    });

    it("回合結束 regainNp 回充", () => {
        const u = unit({ passives: [addState("self", "regainNp", { Value: 500, Turn: 3, Count: -1 })] });
        const s = setup([u]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [], nps: [] });
        expect(report.npAfter[0]).toBe(500);
    });

    it("未支援的效果會警告", () => {
        const u = unit({ skills: [skill([{ func: func("gainNpFromTargets", "self"), vals: {} }, addState("self", "overwriteClassRelation", {})])] });
        const s = setup([u]);
        const { state } = initBattle(s);
        const { report } = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [] });
        expect(report.warnings).toEqual(
            expect.arrayContaining([
                { code: "unsupportedFunc", funcType: "gainNpFromTargets", unit: 0 },
                { code: "unsupportedBuff", buffType: "overwriteClassRelation", unit: 0 },
            ]),
        );
    });

    it("不修改輸入狀態", () => {
        const u = unit({ passives: [gainNp("self", 10000)] });
        const s = setup([u]);
        const { state } = initBattle(s);
        const snapshot = JSON.stringify(state);
        simulateTurn(s, state, { skills: [], nps: [0] });
        expect(JSON.stringify(state)).toBe(snapshot);
    });
});

describe("analyzeTurn", () => {
    it("擊殺機率：HP 介於亂數 0.9～1.1 的傷害之間", () => {
        // 亂數 r 時傷害 ≈ 13800 × r；HP 13800 → r ≥ 1.000 才殺得死 → 100/200
        const u = unit({ passives: [{ func: func("gainNp", "self"), vals: { Value: 10000 } }] });
        const s = setup([u], [[enemy(13800)], [enemy(1)]]);
        const { state } = initBattle(s);
        const a = analyzeTurn(s, state, { skills: [], nps: [0] });
        expect(a.killChance[0]).toBeCloseTo(0.5, 2);
        expect(a.clearChance).toBeCloseTo(0.5, 2);
        expect(a.worst.report.waveCleared).toBe(false);
        expect(a.best.report.waveCleared).toBe(true);
    });
});
