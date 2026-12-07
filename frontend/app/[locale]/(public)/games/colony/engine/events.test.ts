import { afterEach, describe, expect, it, vi } from 'vitest';

// 每日事件的機率：預設 0（只測直接觸發的效果），測每日抽籤時才打開
const chance = vi.hoisted(() => ({ value: 0 }));
vi.mock('./defs', async importOriginal => {
    const mod = await importOriginal<typeof import('./defs')>();
    return { ...mod, get EVENT_CHANCE() { return chance.value; } };
});
afterEach(() => { chance.value = 0; });
import { advance } from './advance';
import { moodOf } from './core';
import {
    GOALS, EFFECT_DAYS, EVENT_HOUR, FIELD_RATE, MAX_COLONISTS, SICK_HOURS_MAX, TICKS_PER_DAY, TICKS_PER_HOUR,
    TRAIT_CONFLICTS, WORKS, type Priority, type TraitId, type WorkId,
} from './defs';
import { triggerEvent } from './events';
import { parseSave, serializeSave, SAVE_VERSION } from './save';
import { minuteOfDay, newColony, type ColonyState } from './state';
import { farmCapacity } from './step';

const NAMES = ['甲', '乙', '丙', '丁', '戊', '己'];
const hours = (n: number) => n * TICKS_PER_HOUR;

/** 技能 5 級、指定特質與優先度 */
function colony(traits: TraitId[] = [], priorities: Partial<Record<WorkId, Priority>> = {}): ColonyState {
    const s = newColony(1, NAMES);
    s.goalsDone = [...GOALS]; // 目標獎勵會改資源與人數，規則測試不要被干擾
    for (const c of s.colonists) {
        c.traits = [...traits];
        for (const w of WORKS) {
            c.skills[w] = { level: 5, xp: 0 };
            c.priorities[w] = priorities[w] ?? 0;
        }
    }
    return s;
}

describe('特質', () => {
    it('開局每人 1–2 個特質、沒有互斥組合', () => {
        for (let seed = 0; seed < 200; seed++) {
            for (const c of newColony(seed, NAMES).colonists) {
                expect(c.traits.length).toBeGreaterThanOrEqual(1);
                expect(c.traits.length).toBeLessThanOrEqual(2);
                expect(new Set(c.traits).size).toBe(c.traits.length);
                for (const [a, b] of TRAIT_CONFLICTS) expect(c.traits.includes(a) && c.traits.includes(b)).toBe(false);
            }
        }
    });

    it('大胃王飽食掉得快 50%', () => {
        const normal = advance(colony(), hours(1));
        const glutton = advance(colony(['glutton']), hours(1));
        expect(70 - glutton.colonists[0].food).toBeCloseTo((70 - normal.colonists[0].food) * 1.5);
    });

    it('勤奮產出 +15%、懶散 −15%', () => {
        const base = colony([], { wood: 1 });
        base.resources.wood = 0;
        const gain = (traits: TraitId[]) => {
            const s = structuredClone(base);
            for (const c of s.colonists) c.traits = traits;
            return advance(s, hours(1)).resources.wood;
        };
        expect(gain(['diligent'])).toBeCloseTo(gain([]) * 1.15);
        expect(gain(['lazy'])).toBeCloseTo(gain([]) * 0.85);
    });

    it('樂天 +10、悲觀 −10 心情', () => {
        const s = colony();
        s.colonists[0].traits = ['optimist'];
        s.colonists[1].traits = ['pessimist'];
        expect(s.colonists.map(c => moodOf(c, s.effects))).toEqual([60, 40, 50]);
    });

    it('好學升級比較快', () => {
        const s = colony([], { stone: 1 });
        s.resources.stone = 0;
        for (const c of s.colonists) c.skills.stone = { level: 0, xp: 0 };
        s.colonists[0].traits = ['fastLearner'];
        // 0 → 1 級一般要 8 小時，好學約 5.3 小時
        const after = advance(s, hours(6));
        expect(after.colonists[0].skills.stone.level).toBe(1);
        expect(after.colonists[1].skills.stone.level).toBe(0);
    });
});

describe('事件', () => {
    it('流浪者加入：名字從名字池拿、其他人得到「新夥伴」，滿 8 人就不再來', () => {
        const s = colony();
        const pool = [...s.namePool];
        expect(triggerEvent(s, 'wanderer')).toBe(true);
        const joined = s.colonists[3];
        expect(pool).toContain(joined.name);
        expect(s.namePool).not.toContain(joined.name);
        expect(s.colonists.slice(0, 3).every(c => c.thoughts.some(t => t.id === 'newcomer'))).toBe(true);
        expect(s.log.at(-1)).toMatchObject({ kind: 'wanderer', name: joined.name });

        while (s.colonists.length < MAX_COLONISTS) triggerEvent(s, 'wanderer');
        expect(triggerEvent(s, 'wanderer')).toBe(false);
        // 名字池用完就用編號
        expect(s.colonists.at(-1)!.name).toMatch(/^#\d+$/);
        expect(new Set(s.colonists.map(c => c.id)).size).toBe(MAX_COLONISTS);
    });

    it('豐收：農田產能 ×1.5、心情 +5，兩天後結束；期間不會再來一個農田效果', () => {
        const s = colony();
        const base = farmCapacity(s);
        expect(base).toBe(2 * FIELD_RATE);
        triggerEvent(s, 'harvest');
        expect(farmCapacity(s)).toBeCloseTo(base * 1.5);
        expect(moodOf(s.colonists[0], s.effects)).toBe(55);
        expect(triggerEvent(s, 'coldSnap')).toBe(false);

        const after = advance(s, EFFECT_DAYS * TICKS_PER_DAY);
        expect(after.effects).toHaveLength(0);
        expect(after.log.some(e => e.kind === 'effectEnd' && e.effect === 'harvest')).toBe(true);
        expect(farmCapacity(after)).toBe(base);
    });

    it('寒流：農田產能 ×0.5、心情 −5', () => {
        const s = colony();
        triggerEvent(s, 'coldSnap');
        expect(farmCapacity(s)).toBeCloseTo(2 * FIELD_RATE * 0.5);
        expect(moodOf(s.colonists[0], s.effects)).toBe(45);
    });

    it('生病：不能工作但照樣吃，最多 48 小時後康復', () => {
        const s = colony([], { wood: 1 });
        s.resources.wood = 0;
        triggerEvent(s, 'sickness');
        const sick = s.colonists.find(c => c.sickUntil !== null)!;
        const id = sick.id;
        const later = advance(s, 1);
        expect(later.colonists.find(c => c.id === id)!.activity.kind).toBe('sick');
        const recovered = advance(later, hours(SICK_HOURS_MAX));
        const c = recovered.colonists.find(x => x.id === id)!;
        expect(c.sickUntil).toBeNull();
        expect(c.food).toBeGreaterThan(0);
        expect(recovered.log.some(e => e.kind === 'sickEnd' && e.name === c.name)).toBe(true);
    });

    it('每日事件只在早上 8 點發生，大約 40% 的日子有事', () => {
        chance.value = 0.4;
        const s = advance(newColony(42, NAMES), TICKS_PER_DAY * 100);
        // 目標獎勵（蓋床、撐過冬天）加入的人是完成目標當下來的，不算每日事件
        const goalTicks = new Set(s.log.filter(e => e.kind === 'goalDone').map(e => e.tick));
        const starts = s.log.filter(e => (e.kind === 'wanderer' && !goalTicks.has(e.tick)) || e.kind === 'effectStart' || e.kind === 'sickStart');
        for (const e of starts) expect(minuteOfDay(e.tick)).toBe(EVENT_HOUR * 60);
        // 日誌只留 200 筆，前面的可能被擠掉，所以只檢查下限
        expect(starts.length).toBeGreaterThan(10);
    });

    it('有事件時一樣確定性、一樣不會死', () => {
        chance.value = 0.4;
        const start = newColony(7, NAMES);
        start.resources.rawFood = 0;
        for (const c of start.colonists) for (const w of WORKS) c.priorities[w] = 0;
        const a = advance(start, TICKS_PER_DAY * 60);
        const b = advance(start, TICKS_PER_DAY * 60);
        expect(a).toEqual(b);
        // 原本三個人都還在（後來加入的流浪者優先度是預設的 3，會去種田，所以不一定挨餓）
        expect(a.colonists.slice(0, 3).map(c => c.id)).toEqual([1, 2, 3]);
        expect(a.log.some(e => e.kind === 'wanderer' || e.kind === 'sickStart' || e.kind === 'effectStart')).toBe(true);
    });

    it('存讀檔保留特質、效果、生病與名字池', () => {
        const s = colony(['glutton', 'optimist']);
        triggerEvent(s, 'harvest');
        triggerEvent(s, 'sickness');
        triggerEvent(s, 'wanderer');
        const save = { version: SAVE_VERSION, rev: 1, lastTs: 0, state: s } as const;
        expect(parseSave(serializeSave(save))?.state).toEqual(s);
        const broken = structuredClone(save) as unknown as { state: { effects: unknown[] } };
        broken.state.effects = [{ id: 'flood', until: 1 }];
        expect(parseSave(JSON.stringify(broken))).toBeNull();
    });
});
