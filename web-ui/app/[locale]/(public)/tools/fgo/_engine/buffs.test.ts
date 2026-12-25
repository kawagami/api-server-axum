import { describe, expect, it } from "vitest";
import { actionValue, consumeCounts, tickTurns } from "./buffs";
import { buff, TABLES } from "./test-fixtures";
import { TRAIT } from "./constants";

const noCtx = { self: [], op: [] };

describe("actionValue", () => {
    it("buffRate：帶指定 trait 的 buff 效果量加倍，其他 buff 不受影響", () => {
        const NP_UP = 3030;
        const rate = buff("buffRate", 1000, { rateUp: [NP_UP] });
        const buffs = [buff("upNpdamage", 200, { traits: [NP_UP] }), buff("upNpdamage", 300, { traits: [NP_UP] }), buff("upNpdamage", 100), rate];
        // (200 + 300) × 2 + 100
        expect(actionValue(TABLES, "npdamage", buffs, noCtx).value).toBe(1100);
        expect(actionValue(TABLES, "npdamage", buffs.slice(0, 3), noCtx).value).toBe(600);
    });

    it("script.INDIVIDUALITIE：持有者側（含場地）沒有該 trait 就不生效", () => {
        const castle = 2829;
        const b = buff("upCommandall", 300, { selfIndiv: castle });
        expect(actionValue(TABLES, "commandAtk", [b], noCtx).value).toBe(1000);
        expect(actionValue(TABLES, "commandAtk", [b], { self: [castle], op: [] }).value).toBe(1300);
    });

    it("fgo-docs 範例：10 層 Buster +50%（maxRate 5000）→ 封頂 5000", () => {
        const buffs = Array.from({ length: 10 }, () => buff("upCommandall", 500, { maxRate: 5000 }));
        expect(actionValue(TABLES, "commandAtk", buffs, noCtx).value).toBe(5000);
    });

    it("atk：baseParam 1000 + 加總", () => {
        const buffs = [buff("upAtk", 200), buff("upAtk", 300), buff("downAtk", 100)];
        expect(actionValue(TABLES, "atk", buffs, noCtx).value).toBe(1400);
    });

    it("damage：baseValue 抵銷 baseParam，回傳純加總", () => {
        expect(actionValue(TABLES, "damage", [buff("upDamage", 800)], noCtx).value).toBe(800);
        expect(actionValue(TABLES, "damage", [], noCtx).value).toBe(0);
    });

    it("卡色條件不符不計入", () => {
        const b = buff("upCommandall", 500, { ckSelf: [TRAIT.cardBuster] });
        expect(actionValue(TABLES, "commandAtk", [b], { self: [TRAIT.cardArts], op: [] }).value).toBe(1000);
        expect(actionValue(TABLES, "commandAtk", [b], { self: [TRAIT.cardBuster], op: [] }).value).toBe(1500);
    });

    it("特攻條件看對手 trait", () => {
        const dragon = 2002;
        const b = buff("upDamage", 800, { ckOp: [dragon] });
        expect(actionValue(TABLES, "damage", [b], { self: [], op: [dragon] }).value).toBe(800);
        expect(actionValue(TABLES, "damage", [b], { self: [], op: [] }).value).toBe(0);
    });

    it("normal limit 下限 0", () => {
        expect(actionValue(TABLES, "atk", [buff("downAtk", 1500)], noCtx).value).toBe(0);
    });
});

describe("回合與次數", () => {
    it("tickTurns：-1 為永久，歸零移除", () => {
        const left = tickTurns([buff("upAtk", 1, { turn: 1 }), buff("upAtk", 2, { turn: 3 }), buff("upAtk", 3, { turn: -1 })]);
        expect(left.map((b) => [b.value, b.turn])).toEqual([
            [2, 2],
            [3, -1],
        ]);
    });

    it("consumeCounts：用到的扣一次，歸零移除", () => {
        const once = buff("upNpdamage", 300, { count: 1 });
        const twice = buff("upNpdamage", 300, { count: 2 });
        const left = consumeCounts([once, twice], [once, twice, once]);
        expect(left).toEqual([twice]);
        expect(twice.count).toBe(1);
    });
});
