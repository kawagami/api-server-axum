import { describe, expect, it } from 'vitest';
import { advance } from './advance';
import {
    BASE_CAP, LEGACY_BELL_TOWER, MAX_SKILL, PERK_DEFS, PERK_SETTLER_FOOD, PERK_STORAGE, PERK_SUPPLIES, START_BUILDINGS, TARGET_UNLIMITED, RELICS, START_COLONISTS, START_RESOURCES, TICKS_PER_HOUR,
} from './defs';
import { buysCost, canBuy, canDepart, legacyEarned, newSettlement } from './legacy';
import { parseSave, serializeSave, SAVE_VERSION, type SaveFile } from './save';
import { capOf, emptyLegacy, newColony, type ColonyState, type Legacy } from './state';
import { farmCapacity } from './step';

const NAMES = ['甲', '乙', '丙', '丁', '戊', '己'];
const relicTotal = (s: ColonyState) => RELICS.reduce((n, r) => n + s.relics[r], 0);

/** 鐘樓蓋好的殖民地：遺物 7 件、銀幣 456 */
function finished(): ColonyState {
    const s = newColony(1, NAMES);
    s.goalsDone.push('bellTower');
    s.relics.saw = 3;
    s.relics.armor = 2;
    s.relics.seeds = 2;
    s.resources.silver = 456;
    return s;
}

const withPerks = (perks: Partial<Legacy['perks']>, points = 0): Legacy => ({ ...emptyLegacy(), points, perks: { ...emptyLegacy().perks, ...perks } });

describe('傳承點數', () => {
    it('鐘樓蓋好才能出發', () => {
        expect(canDepart(newColony(1, NAMES))).toBe(false);
        expect(canDepart(finished())).toBe(true);
    });

    it('鐘樓 10 點＋每件遺物 1 點＋每 100 銀幣 1 點（最多 20 點）', () => {
        const s = finished();
        expect(legacyEarned(s)).toEqual({ bellTower: LEGACY_BELL_TOWER, relics: 7, relicCount: 7, silverWorth: 456, silver: 4, total: 21 });
        // 還沒賣掉的貨品照商隊價算進去
        s.resources.goods = 50.7;
        expect(legacyEarned(s)).toMatchObject({ silverWorth: 506, silver: 5 });
        s.resources.silver = 99999;
        expect(legacyEarned(s).silver).toBe(20);
    });
});

describe('新的荒地', () => {
    it('買加成、剩下的點數留著、第 2 片荒地', () => {
        const s = finished();
        s.legacy.points = 3; // 上次剩的
        const next = newSettlement(s, 7, NAMES, { settlers: 1, supplies: 1 })!; // 15 + 5 = 20，可用 3 + 21 = 24
        expect(next.legacy).toEqual({ generation: 2, points: 4, perks: { ...emptyLegacy().perks, settlers: 1, supplies: 1 } });
        expect(next.tick).toBe(0);
        expect(next.goalsDone).toEqual([]);
        expect(next.resources.silver).toBe(0);
        expect(relicTotal(next)).toBe(0);
    });

    it('點數不夠、超過上限、還沒蓋好鐘樓都不能出發', () => {
        const s = finished();
        expect(newSettlement(s, 7, NAMES, { settlers: 2 })).toBeNull(); // 30 > 21
        expect(canBuy(s, { storage: PERK_DEFS.storage.max + 1 })).toBe(false);
        expect(canBuy(s, { supplies: -1 })).toBe(false);
        expect(newSettlement(newColony(1, NAMES), 7, NAMES, {})).toBeNull();
        expect(buysCost({ heirloom: 1, diligence: 1 })).toBe(PERK_DEFS.heirloom.cost + PERK_DEFS.diligence.cost);
    });

    it('什麼都不買也能出發，點數全部留著', () => {
        const next = newSettlement(finished(), 7, NAMES, {})!;
        expect(next.legacy.points).toBe(21);
        expect(next.legacy.generation).toBe(2);
    });
});

describe('加成的效果', () => {
    it('開局多人、物資、技能、遺物', () => {
        const base = newColony(3, NAMES);
        const s = newColony(3, NAMES, withPerks({ settlers: 2, supplies: 1, veterans: 2, heirloom: 3 }));
        expect(s.colonists).toHaveLength(START_COLONISTS + 2);
        expect(new Set(s.colonists.map(c => c.id)).size).toBe(s.colonists.length);
        expect(s.nextId).toBe(START_COLONISTS + 3);
        expect(s.resources.wood).toBe(START_RESOURCES.wood + PERK_SUPPLIES);
        expect(s.resources.meal).toBe(START_RESOURCES.meal + PERK_SUPPLIES);
        expect(s.resources.silver).toBe(START_RESOURCES.silver);
        // 多的人自帶帳篷和糧食
        expect(s.buildings.bed).toBe(START_BUILDINGS.bed + 2);
        expect(s.resources.rawFood).toBe(START_RESOURCES.rawFood + 2 * PERK_SETTLER_FOOD);
        expect(base.buildings.bed).toBe(START_BUILDINGS.bed);
        // 同一個 seed，開局三人的技能都 +2（上限 MAX_SKILL）
        expect(s.colonists[0].skills.build.level).toBe(Math.min(MAX_SKILL, base.colonists[0].skills.build.level + 2));
        expect(relicTotal(s)).toBe(3);
    });

    it('開局物資不超過倉庫上限', () => {
        const s = newColony(3, NAMES, withPerks({ supplies: 3 }));
        expect(s.resources.wood).toBe(BASE_CAP);
        const roomy = newColony(3, NAMES, withPerks({ supplies: 3, storage: 2 }));
        expect(capOf(roomy)).toBe(BASE_CAP + 2 * PERK_STORAGE);
        expect(roomy.resources.wood).toBe(Math.min(BASE_CAP + 2 * PERK_STORAGE, START_RESOURCES.wood + 3 * PERK_SUPPLIES));
    });

    it('勤奮：工作產出與農田產能變多', () => {
        const plain = newColony(3, NAMES);
        const keen = newColony(3, NAMES, withPerks({ diligence: 4 }));
        expect(farmCapacity(keen) / farmCapacity(plain)).toBeCloseTo(1.2);
        const wood = (s: ColonyState) => {
            for (const c of s.colonists) for (const w of Object.keys(c.priorities) as (keyof typeof c.priorities)[]) c.priorities[w] = w === 'wood' ? 1 : 0;
            return advance(s, TICKS_PER_HOUR).resources.wood - s.resources.wood;
        };
        expect(wood(keen) / wood(plain)).toBeCloseTo(1.2);
    });
});

describe('存檔', () => {
    it('版本 1 的存檔補上預設傳承', () => {
        const state = newColony(5, NAMES) as Partial<ColonyState>;
        delete state.legacy;
        const parsed = parseSave(JSON.stringify({ version: 1, rev: 2, lastTs: 100, state }));
        expect(parsed?.version).toBe(SAVE_VERSION);
        expect(parsed?.state.legacy).toEqual(emptyLegacy());
    });

    it('版本 2 的存檔補上貨品，舊的銀幣目標改回不限', () => {
        const state = newColony(5, NAMES) as unknown as { resources: Record<string, number>; targets: Record<string, number> };
        delete state.resources.goods;
        delete state.targets.goods;
        state.targets.silver = 50;
        const parsed = parseSave(JSON.stringify({ version: 2, rev: 2, lastTs: 100, state }));
        expect(parsed?.version).toBe(SAVE_VERSION);
        expect(parsed?.state.resources.goods).toBe(0);
        expect(parsed?.state.targets.goods).toBe(TARGET_UNLIMITED);
        expect(parsed?.state.targets.silver).toBe(TARGET_UNLIMITED);
        expect(parsed?.state.resources.wood).toBe(START_RESOURCES.wood);
    });

    it('沒有貨品欄位的新版存檔讀不了', () => {
        const state = newColony(5, NAMES) as unknown as { resources: Record<string, number> };
        delete state.resources.goods;
        expect(parseSave(JSON.stringify({ version: SAVE_VERSION, rev: 1, lastTs: 1, state }))).toBeNull();
    });

    it('傳承欄位不對就讀不了', () => {
        const state = newColony(5, NAMES, withPerks({ heirloom: 1 }, 4));
        const save: SaveFile = { version: SAVE_VERSION, rev: 1, lastTs: 1, state };
        expect(parseSave(serializeSave(save))?.state.legacy).toEqual(state.legacy);
        const over = structuredClone(save);
        over.state.legacy.perks.settlers = PERK_DEFS.settlers.max + 1;
        expect(parseSave(JSON.stringify(over))).toBeNull();
        const negative = structuredClone(save);
        negative.state.legacy.points = -1;
        expect(parseSave(JSON.stringify(negative))).toBeNull();
    });
});
