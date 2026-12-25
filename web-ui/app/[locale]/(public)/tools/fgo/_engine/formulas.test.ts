import { describe, expect, it } from "vitest";
import { calcDamage, calcNpGainPerHit, splitHits, type DamageInput } from "./formulas";

describe("calcNpGainPerHit", () => {
    // Atlas fgo-docs deeper/battle/32-bit-float.md 的測試案例（數值是台服資料實際的 np 率）
    it("Abby：第 3 張 Arts、首卡 Arts、Arts +80%、NP 獲得 +30%、爆擊、全部 overkill → 每 hit 1149", () => {
        expect(
            calcNpGainPerHit({
                npRate: 25,
                firstCardBonus: 1000,
                cardAdjustTd: 6000,
                cardMod: 800,
                enemyRate: 1000,
                npGainMod: 300,
                critical: true,
                overkill: true,
            }),
        ).toBe(1149);
    });

    it("Abby 同條件不 overkill → 766（64-bit 會算出 767）", () => {
        expect(
            calcNpGainPerHit({
                npRate: 25,
                firstCardBonus: 1000,
                cardAdjustTd: 6000,
                cardMod: 800,
                enemyRate: 1000,
                npGainMod: 300,
                critical: true,
                overkill: false,
            }),
        ).toBe(766);
    });

    it("Melt：第 3 張 Quick、首卡 Arts、Quick +188%、爆擊、無 overkill → 每 hit 1243", () => {
        expect(
            calcNpGainPerHit({
                npRate: 92,
                firstCardBonus: 1000,
                cardAdjustTd: 2000,
                cardMod: 1880,
                enemyRate: 1000,
                npGainMod: 0,
                critical: true,
                overkill: false,
            }),
        ).toBe(1243);
    });

    it("Arts 寶具：0.86% × 3 × 敵方 1.2 → 每 hit 309（無首卡加成）", () => {
        // 86 × 3 = 258；× 1.2 = 309.6 → 309
        expect(
            calcNpGainPerHit({
                npRate: 86,
                firstCardBonus: 0,
                cardAdjustTd: 3000,
                cardMod: 0,
                enemyRate: 1200,
                npGainMod: 0,
                critical: false,
                overkill: false,
            }),
        ).toBe(309);
    });

    it("Buster 寶具沒有 NP 回收", () => {
        expect(
            calcNpGainPerHit({
                npRate: 86,
                firstCardBonus: 0,
                cardAdjustTd: 0,
                cardMod: 500,
                enemyRate: 1000,
                npGainMod: 0,
                critical: false,
                overkill: true,
            }),
        ).toBe(0);
    });
});

const base: DamageInput = {
    atk: 10000,
    npValue: 4000,
    firstCardBonus: 0,
    cardAdjustAtk: 1500,
    cardMod: 0,
    classAtkRate: 1000,
    classRelation: 1000,
    attributeRelation: 1000,
    random: 1000,
    atkMod: 0,
    specialDefMod: 0,
    powerMod: 0,
    npDamageMod: 0,
    damageSpecialMod: 0,
    superEffective: 1000,
    dmgPlusAdd: 0,
    selfDmgCutAdd: 0,
};

describe("calcDamage", () => {
    it("無 buff：10000 × 4 × 1.5 × 0.23 = 13800", () => {
        expect(calcDamage(base)).toBe(13800);
    });

    it("職階補正 0.9、克制 2.0、屬性 1.1、亂數 0.9", () => {
        // 13800 × 0.9 × 2 × 1.1 × 0.9 = 24591.6 → 24591（float32 誤差遠小於 1）
        const d = calcDamage({ ...base, classAtkRate: 900, classRelation: 2000, attributeRelation: 1100, random: 900 });
        expect(d).toBeGreaterThanOrEqual(24590);
        expect(d).toBeLessThanOrEqual(24592);
    });

    it("卡色 +50%、攻擊 +20%、寶具威力 +30%：13800 × 1.5 × 1.2 × 1.3 ≈ 32292", () => {
        const d = calcDamage({ ...base, cardMod: 500, atkMod: 200, npDamageMod: 300 });
        expect(Math.abs(d - 32292)).toBeLessThanOrEqual(1);
    });

    it("特攻 150% 與固定傷害", () => {
        expect(calcDamage({ ...base, superEffective: 1500, dmgPlusAdd: 1000 })).toBe(13800 * 1.5 + 1000);
    });

    it("防禦大幅提升時攻擊項下限為 0", () => {
        expect(calcDamage({ ...base, atkMod: -2000, dmgPlusAdd: 500 })).toBe(500);
    });
});

describe("splitHits", () => {
    it("總和等於總傷害，最後一 hit 補餘數", () => {
        const hits = splitHits(10001, [33, 67]);
        expect(hits).toEqual([3300, 6701]);
        expect(hits.reduce((a, b) => a + b, 0)).toBe(10001);
    });
});
