import { describe, expect, it } from "vitest";
import { analyzeTurn } from "./analyze";
import { initBattle, previewSkills, simulateTurn } from "./battle";
import { TRAIT } from "./constants";
import { addState, buff, buffSpec, enemy, func, npFunc, TABLES, unit } from "./test-fixtures";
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

    it("一波超過 3 隻：前 3 隻上場，其餘進後排", () => {
        const { state } = initBattle(setup([unit()], [[enemy(1), enemy(2), enemy(3), enemy(4)]]));
        expect(state.enemies.map((e) => e.hp)).toEqual([1, 2, 3]);
        expect(state.reserve.map((r) => r.spec.hp)).toEqual([4]);
        expect(state.enemies.map((e) => e.uid)).toEqual([0, 1, 2]);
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

    it("附加 5 技能再裝填：用後冷卻 -1、每技能限 1 次、總次數用完就沒了", () => {
        const append5 = (count: number) => addState("self", "shortenSkillAfterUseSkill", { Value: 1, Count: count, Turn: -1, ShortenMaxCountEachSkill: [1, 1, 1] });
        const noop = (cd: number) => skill([gainNp("self", 0)], cd);
        const u = unit({ passives: [append5(1)], skills: [noop(7), noop(8), noop(5)] });
        const s = setup([u], [[enemy(100000)]]);
        const { state } = initBattle(s);
        const t1 = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0 }, { kind: "skill", unit: 0, skill: 1 }], nps: [] });
        // 7 → 6（再裝填）→ 回合結束 5；第二個技能時次數已用完：8 → 7
        expect(t1.state.party[0].cooldowns).toEqual([5, 7, 0]);
        expect(t1.state.party[0].buffs).toHaveLength(0);
        expect(t1.report.warnings.filter((w) => w.code === "unsupportedBuff")).toEqual([]);

        // 同一技能第二次不再觸發（冷卻 1 的技能：第一次 1 → 0，第二次留 1 → 回合結束 0）
        const v = unit({ passives: [append5(3)], skills: [noop(1)] });
        const sv = setup([v], [[enemy(100000)]]);
        const r1 = simulateTurn(sv, initBattle(sv).state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [] });
        expect(r1.state.party[0].buffs[0].count).toBe(2);
        const r2 = simulateTurn(sv, r1.state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [] });
        expect(r2.report.warnings).toEqual([]);
        expect(r2.state.party[0].buffs[0].count).toBe(2);
        // simulateTurn 不能改到輸入狀態（skillUses 要深拷貝）
        expect(r1.state.party[0].buffs[0].skillUses).toEqual([1, 0, 0]);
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

describe("P3：後排、場地、觸發、數量特攻", () => {
    it("後排在寶具之間遞補，下一發打得到；全部清完才算清場", () => {
        // 第 1 發清掉前排 3 隻 → 後排 1 隻補進第 1 格 → 第 2 發打它
        const u = unit({ passives: [gainNp("self", 10000)] });
        const s = setup([u, u], [[enemy(100), enemy(100), enemy(100), enemy(200)], [enemy(1)]]);
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [], nps: [0, 1] });
        expect(report.nps.map((n) => n.targets.map((t) => t.uid))).toEqual([[0, 1, 2], [3]]);
        expect(report.waveCleared).toBe(true);
        expect(next.wave).toBe(1);
    });

    it("後排還沒清完就不算清場", () => {
        const u = unit({ passives: [gainNp("self", 10000)] });
        const s = setup([u], [[enemy(100), enemy(100), enemy(100), enemy(200)], [enemy(1)]]);
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [], nps: [0] });
        expect(report.waveCleared).toBe(false);
        expect(next.enemies[0].spec.hp).toBe(200);
        expect(next.reserve).toHaveLength(0);
    });

    it("funcquestTvals：場地不符的效果不套用", () => {
        const sunlight = 2038;
        const passive = { func: func("addStateShort", "self", buffSpec("upAtk"), [], [sunlight]), vals: { Value: 500, Turn: -1, Count: -1 } };
        const u = unit({ passives: [gainNp("self", 10000), passive] });
        const waves = [[enemy(10_000_000)]];
        const off = initBattle({ ...setup([u], waves) });
        expect(off.state.party[0].buffs).toHaveLength(0);
        const on = initBattle({ ...setup([u], waves), fieldTraits: [sunlight] });
        expect(on.state.party[0].buffs).toHaveLength(1);
    });

    it("attackAfterFunction：Buster 寶具打完每個敵人各觸發一次；MainOnly 只一次；有次數會扣", () => {
        const triggers = new Map([[900, { id: 900, funcs: [{ func: func("gainNp", "self"), svalsByLevel: [{ Value: 1000 }] }] }]]);
        const after = { func: func("addStateShort", "self", buffSpec("attackAfterFunction", { ckSelf: [TRAIT.cardBuster] })), vals: { Value: 900, Value2: 1, Turn: -1, Count: 3 } };
        const main = { func: func("addStateShort", "self", buffSpec("attackAfterFunctionMainOnly")), vals: { Value: 900, Value2: 1, Turn: -1, Count: -1 } };
        const u = unit({ passives: [gainNp("self", 10000), after, main] });
        const s = { ...setup([u], [[enemy(10_000_000), enemy(10_000_000)]]), triggers };
        const { state } = initBattle(s);
        const { state: next, report } = simulateTurn(s, state, { skills: [], nps: [0] });
        // 2 個敵人 × 10% + MainOnly 10%（Buster 寶具無回收）
        expect(report.npAfter[0]).toBe(3000);
        expect(next.party[0].buffs.find((b) => b.spec.type === "attackAfterFunction")?.count).toBe(1);
    });

    it("selfturnendFunction 回合結束觸發；delayFunction 到期才觸發；沒抓到技能資料會警告", () => {
        const triggers = new Map([[901, { id: 901, funcs: [{ func: func("gainNp", "ptAll"), svalsByLevel: [{ Value: 500 }, { Value: 1500 }] }] }]]);
        const turnEnd = addState("self", "selfturnendFunction", { Value: 901, Value2: 2, Turn: 3, Count: -1 });
        const delay = addState("self", "delayFunction", { Value: 901, Value2: 1, Turn: 2, Count: -1 });
        const missing = addState("self", "selfturnendFunction", { Value: 999, Value2: 1, Turn: 1, Count: -1 });
        const u = unit({ skills: [skill([turnEnd, delay, missing])] });
        const s = { ...setup([u, unit()], [[enemy(10_000_000)]]), triggers };
        const { state } = initBattle(s);
        const t1 = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [] });
        expect(t1.report.npAfter).toEqual([1500, 1500]);
        expect(t1.report.warnings).toContainEqual({ code: "triggerMissing", buffType: "selfturnendFunction", skillId: 999, unit: 0 });
        // 第 2 回合結束：turnEnd 再 15% ＋ delay 到期 5%
        const t2 = simulateTurn(s, t1.state, { skills: [], nps: [] });
        expect(t2.report.npAfter).toEqual([3500, 3500]);
    });

    it("damageNpIndividualSum：數目標身上的 trait，0 個無特攻", () => {
        const poison = 3011;
        const np = {
            ...unit().np,
            funcs: [npFunc(func("damageNpIndividualSum", "enemyAll"), { Value: 4000, Value2: 1000, Target: 1, Correction: 150, TargetList: [poison], ParamAddMaxCount: 10 })],
        };
        const u = unit({ np, passives: [gainNp("self", 10000)] });
        const s = setup([u], [[enemy(10_000_000), enemy(10_000_000)]]);
        const { state } = initBattle(s);
        state.enemies[0].buffs.push(buff("burn", 0, { traits: [poison] }), buff("burn", 0, { traits: [poison] }));
        const { report } = simulateTurn(s, state, { skills: [], nps: [0] }, 1000);
        // 2 層毒：1000 + 150 × 2 = 1.3 倍
        expect(report.nps[0].targets.map((t) => t.damage)).toEqual([17940, 13800]);
    });
});

describe("換人（Order Change）", () => {
    const plugsuit = { id: 20, name: "mc", skills: [skill([gainNp("ptAll", 0)], 13), skill([gainNp("ptAll", 0)], 13), skill([{ func: func("replaceMember", "ptselectOneSub"), vals: { Value: 1 } }], 13)] };
    const swap = (out: number, inn: number) => ({ kind: "mc" as const, skill: 2, swap: { out, in: inn } });

    function orderSetup(party: UnitSpec[], frontline: number): BattleSetup {
        return { party, frontline, mysticCode: plugsuit, waves: [[enemy(1e9)]], tables: TABLES };
    }

    it("開場只有前排上場；後排的被動在第一次上場時才套用、只套一次", () => {
        const back = unit({ passives: [gainNp("self", 5000)] });
        const s = orderSetup([unit(), unit(), unit(), back], 3);
        const { state } = initBattle(s);
        expect(state.field).toEqual([0, 1, 2]);
        expect(state.party[3].np).toBe(0);

        const t1 = simulateTurn(s, state, { skills: [swap(1, 3)], nps: [] });
        expect(t1.state.field).toEqual([0, 3, 2]);
        expect(t1.state.party[3].np).toBe(5000);

        // 換回去再換上來（用另一個實例模擬冷卻已好）：被動不重套
        const back2 = simulateTurn(s, { ...t1.state, mcCooldowns: [0, 0, 0] }, { skills: [swap(3, 1)], nps: [] });
        const again = simulateTurn(s, { ...back2.state, mcCooldowns: [0, 0, 0] }, { skills: [swap(1, 3)], nps: [] });
        expect(again.state.party[3].np).toBe(5000);
    });

    it("後排不能放技能與寶具；全隊效果只給場上的人", () => {
        const buffer = unit({ skills: [skill([gainNp("ptAll", 3000)])] });
        const s = orderSetup([buffer, unit({ passives: [gainNp("self", 10000)] })], 1);
        const { state } = initBattle(s);
        const r = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 1, skill: 0 }, { kind: "skill", unit: 0, skill: 0 }], nps: [1] });
        expect(r.report.warnings).toContainEqual({ code: "notOnField", unit: 1 });
        expect(r.report.nps).toHaveLength(0);
        expect(r.state.party[0].np).toBe(3000);
        // 後排還沒上場，被動也還沒套用
        expect(r.state.party[1].np).toBe(0);
    });

    it("換下場的人保留 buff；在後排時冷卻與 buff 回合數不減", () => {
        const a = unit({ skills: [skill([addState("self", "upAtk", { Value: 200, Turn: 3, Count: -1 })], 5)] });
        const s = orderSetup([a, unit()], 1);
        const { state } = initBattle(s);
        const r = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0 }, swap(0, 1)], nps: [] });
        expect(r.state.field).toEqual([1]);
        expect(r.state.party[0].cooldowns[0]).toBe(5);
        expect(r.state.party[0].buffs[0].turn).toBe(3);
    });

    it("換人對象不合法就不換、發警告", () => {
        const s = orderSetup([unit(), unit()], 1);
        const { state } = initBattle(s);
        const r = simulateTurn(s, state, { skills: [swap(1, 0)], nps: [] });
        expect(r.report.warnings).toContainEqual({ code: "swapInvalid" });
        expect(r.state.field).toEqual([0]);
    });

    it("換上來的人同一回合就能放寶具", () => {
        const s = orderSetup([unit(), unit({ passives: [gainNp("self", 10000)] })], 1);
        const { state } = initBattle(s);
        const r = simulateTurn(s, state, { skills: [swap(0, 1)], nps: [1] }, 1000);
        expect(r.report.nps.map((n) => n.unit)).toEqual([1]);
    });
});

describe("previewSkills", () => {
    it("減冷卻當回合生效：被減到 0 的技能同一回合可以再放", () => {
        const shorten = skill([{ func: func("shortenSkill", "self"), vals: { Value: 2 } }], 8);
        const charge = skill([gainNp("self", 1000)], 2);
        const s = setup([unit({ skills: [shorten, charge] })]);
        const { state } = initBattle(s);
        const plan = { skills: [{ kind: "skill" as const, unit: 0, skill: 1 }, { kind: "skill" as const, unit: 0, skill: 0 }], nps: [] };
        const after = previewSkills(s, state, plan);
        // S2 冷卻 2 → S1 減 2 → 0；S1 自己也被減（目前引擎先設冷卻再結算效果）
        expect(after.party[0].cooldowns).toEqual([6, 0, 0]);
        expect(after.party[0].np).toBe(1000);
        expect(state.party[0].np).toBe(0);

        const again = simulateTurn(s, state, { ...plan, skills: [...plan.skills, { kind: "skill", unit: 0, skill: 1 }] });
        expect(again.report.warnings).toEqual([]);
        expect(again.state.party[0].np).toBe(2000);
    });
});

describe("場地變化與行動限制", () => {
    const CASTLE = 2829;
    const fieldNp = npFunc(func("addFieldChangeToField", "self", buffSpec("toFieldChangeField", { name: "場地變化〔千年城〕" })), { FieldIndividuality: [CASTLE], Turn: 3 });
    const dmg = npFunc(func("damageNp", "enemyAll"), { Value: 4000 });

    it("寶具改場地：持續 3 回合（含當回合）、跨波保留；限場地的被動與 funcquestTvals 之後才生效", () => {
        const arc = unit({
            np: { ...unit().np, funcs: [fieldNp, dmg] },
            passives: [addState("self", "upCommandall", { Value: 300, Turn: -1, Count: -1 }, { selfIndiv: CASTLE })],
            skills: [skill([{ func: func("gainNp", "self", undefined, [], [CASTLE]), vals: { Value: 3000 } }], 1)],
        });
        const s = setup([arc], [[enemy(1)], [enemy(1e9)], [enemy(1e9)]]);
        const { state } = initBattle(s);
        state.party[0].np = 10000;
        // 場地變化前：限千年城的 NP 技能不生效
        const t1 = simulateTurn(s, state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [0] });
        expect(t1.report.npAfter).toEqual([0]);
        expect(t1.state.fieldChanges).toEqual([{ name: "場地變化〔千年城〕", traits: [CASTLE], turn: 2 }]);
        expect(t1.state.wave).toBe(1);
        const npBefore = t1.state.party[0].np;
        // 下一回合：技能在千年城上生效
        const t2 = simulateTurn(s, t1.state, { skills: [{ kind: "skill", unit: 0, skill: 0 }], nps: [] });
        expect(t2.state.party[0].np).toBe(npBefore + 3000);
        expect(t2.state.fieldChanges[0].turn).toBe(1);
        const t3 = simulateTurn(s, t2.state, { skills: [], nps: [] });
        expect(t3.state.fieldChanges).toEqual([]);
    });

    it("限場地的被動提高場地變化後的寶具傷害", () => {
        const arc = unit({
            np: { ...unit().np, funcs: [fieldNp, dmg] },
            passives: [addState("self", "upCommandall", { Value: 300, Turn: -1, Count: -1 }, { selfIndiv: CASTLE })],
        });
        const plain = unit({ np: { ...unit().np, funcs: [dmg] }, passives: arc.passives });
        const hit = (u: UnitSpec) => {
            const s = setup([u], [[enemy(1e9)]]);
            const { state } = initBattle(s);
            state.party[0].np = 10000;
            return simulateTurn(s, state, { skills: [], nps: [0] }).report.nps[0].targets[0].damage;
        };
        // 改場地在傷害函式之前 → 當發寶具就吃到 Buster +30%
        expect(hit(arc) / hit(plain)).toBeCloseTo(1.3, 2);
    });

    it("donotReplace 不能被換下；donotAct / donotNoble 不能開寶具", () => {
        const plugsuit = { id: 20, name: "mc", skills: [skill([]), skill([]), skill([{ func: func("replaceMember", "ptselectOneSub"), vals: {} }], 13)] };
        const s: BattleSetup = { party: [unit(), unit(), unit(), unit()], frontline: 3, mysticCode: plugsuit, waves: [[enemy(1e9)]], tables: TABLES };
        const { state } = initBattle(s);
        state.party[0].buffs.push(buff("donotReplace", 0));
        state.party[1].buffs.push(buff("donotAct", 0));
        state.party[2].buffs.push(buff("donotNoble", 0));
        for (const u of state.party) u.np = 10000;
        const r = simulateTurn(s, state, { skills: [{ kind: "mc", skill: 2, swap: { out: 0, in: 3 } }], nps: [0, 1, 2] });
        expect(r.report.warnings).toContainEqual({ code: "swapBlocked", unit: 0 });
        expect(r.state.field).toEqual([0, 1, 2]);
        expect(r.report.warnings).toContainEqual({ code: "npBlocked", unit: 1 });
        expect(r.report.warnings).toContainEqual({ code: "npBlocked", unit: 2 });
        expect(r.report.nps.map((n) => n.unit)).toEqual([0]);
    });
});
