import { describe, expect, it } from "vitest";
import { duplicateTags, emptyPlanner, npPercent, slotLabels, parsePlanner, questToWaves, runPlanner, toEnemySpec } from "./planner-model";
import { enemy, func, TABLES, unit } from "./_engine/test-fixtures";

const charged = (name: string) => unit({ name, passives: [{ func: func("gainNp", "self"), vals: { Value: 10000 } }] });

describe("runPlanner", () => {
    it("空格不進 party；回合計畫的格子 index 轉成 party index", () => {
        const a = charged("a");
        const c = charged("c");
        const run = runPlanner({
            units: [a, null, c],
            waves: [[enemy(1)], [enemy(1)]],
            // 第 3 格開寶具；指到空格（第 2 格）的指令會被丟掉
            turns: [{ skills: [], nps: [2, 1] }],
            tables: TABLES,
        });
        expect(run.partyToSlot).toEqual([0, 2]);
        expect(run.turns[0].analysis.worst.report.nps.map((n) => n.unit)).toEqual([1]);
    });

    it("全部清完後不再模擬後面的回合", () => {
        const run = runPlanner({
            units: [charged("a")],
            waves: [[enemy(1)]],
            turns: [
                { skills: [], nps: [0] },
                { skills: [], nps: [] },
            ],
            tables: TABLES,
        });
        expect(run.turns).toHaveLength(1);
        expect(run.finished).toBe(true);
    });

    it("下一回合沿用保底路線的狀態（NP 槽延續）", () => {
        const run = runPlanner({
            units: [charged("a")],
            waves: [[enemy(10_000_000)]],
            turns: [
                { skills: [], nps: [] },
                { skills: [], nps: [] },
            ],
            tables: TABLES,
        });
        expect(run.turns[1].start.party[0].np).toBe(10000);
        expect(run.turns[1].start.turn).toBe(2);
    });
});

describe("questToWaves", () => {
    const qe = (deckId: number, deck: string, hp: number) => ({
        deckId,
        deck,
        name: `敵${hp}`,
        hp,
        svt: { name: "e", className: "caster", attribute: "earth", face: "https://static.atlasacademy.io/JP/Enemys/1.png" },
        traits: [{ id: 104, name: "classCaster" }],
        serverMod: { tdRate: 1200 },
    });

    it("依 wave / deckId 排序、略過非 enemy deck、超過 6 隻截斷並記下波次", () => {
        const { waves, truncated } = questToWaves({
            id: 1,
            phase: 3,
            name: "q",
            stages: [
                { wave: 2, enemies: [1, 2, 3, 4, 5, 6, 7].map((i) => qe(i, "enemy", 20 + i)) },
                { wave: 1, enemies: [qe(2, "enemy", 12), qe(1, "enemy", 11), qe(3, "call", 99)] },
                { wave: 3, enemies: [] },
            ],
        });
        expect(waves.map((w) => w.map((e) => e.hp))).toEqual([
            [11, 12],
            [21, 22, 23, 24, 25, 26],
        ]);
        expect(truncated).toEqual([1]);
        expect(waves[0][0]).toMatchObject({ className: "caster", tdRate: 1200, traits: [104], name: "敵11" });
    });
});

describe("toEnemySpec", () => {
    it("自動補上職階與屬性 trait", () => {
        const e = toEnemySpec({ className: "rider", attribute: "sky", hp: 5, tdRate: 1200, traits: [2002] });
        expect(e.traits).toEqual(expect.arrayContaining([2002, 103, 200]));
        expect(e.name).toBe("Rider");
    });
});

describe("parsePlanner", () => {
    it("壞掉的 JSON 回 null", () => {
        expect(parsePlanner("{oops")).toBeNull();
        expect(parsePlanner(null)).toBeNull();
    });

    it("來回序列化不變", () => {
        const p = emptyPlanner();
        p.slots[1] = {
            svtId: 100100,
            cfg: { level: 0, npLevel: 5, skillLevels: [10, 9, 8], appendNp: 10, appendAntiClass: 0, appendCd: 0, fou: 2000, ceId: 9400340, ceLevel: 0, ceMlb: true, support: true },
        };
        p.mc = { id: 210, level: 10 };
        p.turns = [{ skills: [{ kind: "skill", unit: 1, skill: 2, ally: 1 }, { kind: "mc", skill: 0 }], nps: [1], enemyTarget: 2 }];
        expect(parsePlanner(JSON.stringify(p))).toEqual(JSON.parse(JSON.stringify(p)));
    });

    it("超出範圍的值退回預設、非法指令丟掉", () => {
        const raw = JSON.stringify({
            slots: [{ svtId: 1, cfg: { npLevel: 99, skillLevels: ["x", 3] } }, "junk"],
            waves: [[{ className: "not a class!", hp: -5 }], []],
            turns: [{ skills: [{ kind: "skill", unit: 7, skill: 0 }, { kind: "mc", skill: 5 }], nps: [0, 9] }],
        });
        const p = parsePlanner(raw)!;
        expect(p.slots[0]?.cfg.npLevel).toBe(1);
        expect(p.slots[0]?.cfg.skillLevels).toEqual([10, 3, 10]);
        expect(p.slots[1]).toBeNull();
        expect(p.waves[0][0]).toMatchObject({ className: "saber", hp: 10000 });
        // 空的波次丟掉
        expect(p.waves).toHaveLength(1);
        expect(p.turns[0]).toEqual({ skills: [], nps: [0], enemyTarget: undefined });
    });

    it("未來活動旗標只在日服關卡上保留", () => {
        const quest = (region: string) => JSON.stringify({ quest: { id: 1, phase: 3, name: "q", region, future: true, truncated: [] } });
        expect(parsePlanner(quest("JP"))?.quest).toEqual({ id: 1, phase: 3, name: "q", region: "JP", future: true, truncated: [] });
        expect(parsePlanner(quest("TW"))?.quest).toEqual({ id: 1, phase: 3, name: "q", region: "TW", truncated: [] });
    });
});

describe("npPercent", () => {
    it("無條件捨去到 0.1%", () => {
        expect(npPercent(9999)).toBe("99.9");
        expect(npPercent(10000)).toBe("100.0");
        expect(npPercent(926)).toBe("9.2");
    });
});

describe("換人與 6 格", () => {
    it("舊的 3 格存檔補成 6 格；swap 指令讀回來", () => {
        const raw = JSON.stringify({
            slots: [{ svtId: 1 }, null, { svtId: 2 }],
            turns: [{ skills: [{ kind: "mc", skill: 2, swap: { out: 0, in: 3 } }, { kind: "mc", skill: 1, swap: { out: 9, in: 3 } }], nps: [3] }],
        });
        const p = parsePlanner(raw)!;
        expect(p.slots).toHaveLength(6);
        expect(p.slots[2]?.svtId).toBe(2);
        expect(p.turns[0].skills).toEqual([
            { kind: "mc", skill: 2, ally: undefined, enemy: undefined, swap: { out: 0, in: 3 } },
            { kind: "mc", skill: 1, ally: undefined, enemy: undefined },
        ]);
        expect(p.turns[0].nps).toEqual([3]);
    });
});

describe("duplicateTags / slotLabels", () => {
    it("只有同名的格子加 #格子號", () => {
        const names = ["斯卡蒂", "斯卡蒂", "阿周那", null, undefined, null];
        expect(duplicateTags(names)).toEqual(["#1", "#2", null, null, null, null]);
        expect(slotLabels(names)).toEqual(["斯卡蒂 #1", "斯卡蒂 #2", "阿周那", "", "", ""]);
    });

    it("後排同名也算，號碼是格子號", () => {
        expect(duplicateTags(["A", null, null, "A", null, null])).toEqual(["#1", null, null, "#4", null, null]);
    });

    it("沒有同名就都是 null", () => {
        expect(duplicateTags(["A", "B", "C"])).toEqual([null, null, null]);
    });
});
