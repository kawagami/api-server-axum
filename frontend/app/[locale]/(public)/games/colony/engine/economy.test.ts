import { describe, expect, it, vi } from 'vitest';
import { advance } from './advance';
import { canResearch, canTrade, setResearch, trade } from './actions';
import {
    GOALS, CARAVAN_HOURS, CRAFT_WOOD, FIELD_RATE, GREENHOUSE_WINTER_FARM, SEASON_DAYS, START_SILVER_TARGET, TICKS_PER_DAY,
    TICKS_PER_HOUR, TRADE_BUNDLE, TRADE_PRICE, WORKS, type Priority, type WorkId,
} from './defs';
import { triggerEvent } from './events';
import { parseSave, serializeSave, SAVE_VERSION } from './save';
import { capFor, dayOf, newColony, seasonOf, type ColonyState } from './state';
import { farmCapacity } from './step';

// 每日隨機事件關掉，需要的事件直接 triggerEvent
vi.mock('./defs', async importOriginal => ({ ...(await importOriginal<typeof import('./defs')>()), EVENT_CHANCE: 0 }));

const hours = (n: number) => n * TICKS_PER_HOUR;
const days = (n: number) => n * TICKS_PER_DAY;

function colony(priorities: Partial<Record<WorkId, Priority>> = {}): ColonyState {
    const s = newColony(1, ['甲', '乙', '丙']);
    s.goalsDone = [...GOALS]; // 目標獎勵會改資源與人數，規則測試不要被干擾
    for (const c of s.colonists) {
        c.traits = [];
        for (const w of WORKS) {
            c.skills[w] = { level: 5, xp: 0 };
            c.priorities[w] = priorities[w] ?? 0;
        }
    }
    return s;
}

describe('季節', () => {
    it('第 1 天春天，每 7 天換季，28 天一輪', () => {
        const at = (day: number) => seasonOf(days(day - 1));
        expect([at(1), at(SEASON_DAYS), at(SEASON_DAYS + 1), at(22), at(28), at(29)])
            .toEqual(['spring', 'spring', 'summer', 'winter', 'winter', 'spring']);
    });

    it('換季那天 00:00 寫日誌', () => {
        const s = advance(colony(), days(SEASON_DAYS) + 1);
        const e = s.log.find(x => x.kind === 'seasonStart')!;
        expect(e).toMatchObject({ season: 'summer' });
        expect(dayOf(e.tick)).toBe(SEASON_DAYS + 1);
    });

    it('冬天農田只剩 1/4；研究溫室後是 0.6；肥料 +25%', () => {
        const s = colony();
        const base = 2 * FIELD_RATE;
        expect(farmCapacity(s)).toBe(base);
        s.tick = days(21) + hours(2); // 第 22 天，冬天
        expect(farmCapacity(s)).toBeCloseTo(base * 0.25);
        s.research.done.push('greenhouse');
        expect(farmCapacity(s)).toBeCloseTo(base * GREENHOUSE_WINTER_FARM);
        s.research.done.push('fertilizer');
        expect(farmCapacity(s)).toBeCloseTo(base * GREENHOUSE_WINTER_FARM * 1.25);
    });

    it('冬天不會豐收、夏天不會寒流', () => {
        const winter = colony();
        winter.tick = days(21);
        expect(triggerEvent(winter, 'harvest')).toBe(false);
        expect(triggerEvent(winter, 'coldSnap')).toBe(true);
        const summer = colony();
        summer.tick = days(8);
        expect(triggerEvent(summer, 'coldSnap')).toBe(false);
    });
});

describe('工藝', () => {
    it('要有工作台；2 木材換 1 銀幣，做到銀幣目標就停', () => {
        const none = advance(colony({ craft: 1 }), 1);
        expect(none.colonists[0].activity.kind).toBe('train');

        const s = colony({ craft: 1 });
        s.buildings.workbench = 1;
        s.resources.wood = 100;
        const after = advance(s, hours(1));
        // 3 人 × 每小時 1 銀幣
        expect(after.resources.silver).toBeCloseTo(3);
        expect(after.resources.wood).toBeCloseTo(100 - 3 * CRAFT_WOOD);

        const capped = advance(s, days(3));
        expect(capped.resources.silver).toBeCloseTo(START_SILVER_TARGET);
    });

    it('銀幣沒有上限（不佔倉庫）', () => {
        expect(capFor(colony(), 'silver')).toBe(Infinity);
        expect(capFor(colony(), 'wood')).toBe(100);
    });
});

describe('研究', () => {
    it('要有研究台、選了項目才會研究；完成後寫日誌、清空目前項目', () => {
        let s = colony({ research: 1 });
        expect(advance(s, 1).colonists[0].activity.kind).toBe('train');
        s.buildings.researchBench = 1;
        expect(advance(s, 1).colonists[0].activity.kind).toBe('train'); // 還沒選
        s = setResearch(s, 'stove');
        // 3 人 × 每小時 3 點，50 點約 5.6 小時
        const after = advance(s, hours(6));
        expect(after.research.done).toEqual(['stove']);
        expect(after.research.current).toBeNull();
        expect(after.log.some(e => e.kind === 'researchDone' && e.research === 'stove')).toBe(true);
    });

    it('切換研究不會讓進度歸零', () => {
        let s = colony({ research: 1 });
        s.buildings.researchBench = 1;
        s = setResearch(s, 'masonry');
        s = advance(s, hours(2));
        const progress = s.research.progress.masonry!;
        expect(progress).toBeCloseTo(18);
        s = setResearch(s, 'woodcraft');
        s = advance(s, hours(1));
        expect(s.research.progress.masonry).toBeCloseTo(progress);
        expect(s.research.progress.woodcraft).toBeCloseTo(9);
    });

    it('溫室要先研究肥料；完成的不能再選', () => {
        const s = colony();
        expect(canResearch(s, 'greenhouse')).toBe(false);
        expect(setResearch(s, 'greenhouse')).toBe(s);
        s.research.done.push('fertilizer');
        expect(canResearch(s, 'greenhouse')).toBe(true);
        expect(canResearch(s, 'fertilizer')).toBe(false);
    });

    it('改良爐灶讓烹飪快 50%', () => {
        const base = colony({ cook: 1 });
        base.buildings.campfire = 1;
        base.resources.rawFood = 100;
        const plain = advance(base, hours(1)).resources.meal;
        const withStove = structuredClone(base);
        withStove.research.done.push('stove');
        expect(advance(withStove, hours(1)).resources.meal).toBeCloseTo(plain * 1.5);
    });

    it('醫術讓生病時間減半', () => {
        const s = colony();
        s.research.done.push('medicine');
        triggerEvent(s, 'sickness');
        const c = s.colonists.find(x => x.sickUntil !== null)!;
        expect(c.sickUntil! - s.tick).toBeLessThanOrEqual(hours(24));
    });
});

describe('商隊', () => {
    it('沒有商隊不能交易；來了可以買賣，停留 24 小時後離開', () => {
        const s = colony();
        s.resources.wood = 50;
        expect(canTrade(s, 'wood', 'sell')).toBe(false);
        triggerEvent(s, 'caravan');
        expect(triggerEvent(s, 'caravan')).toBe(false);

        const sold = trade(s, 'wood', 'sell');
        expect(sold.resources.wood).toBe(50 - TRADE_BUNDLE);
        expect(sold.resources.silver).toBe(TRADE_PRICE.wood.sell);

        const left = advance(s, hours(CARAVAN_HOURS));
        expect(left.caravan).toBeNull();
        expect(left.log.some(e => e.kind === 'caravanLeave')).toBe(true);
    });

    it('銀幣不夠或倉庫放不下都不能買', () => {
        const s = colony();
        triggerEvent(s, 'caravan');
        s.resources.silver = TRADE_PRICE.meal.buy - 1;
        expect(canTrade(s, 'meal', 'buy')).toBe(false);
        s.resources.silver = 100;
        expect(canTrade(s, 'meal', 'buy')).toBe(true);
        const bought = trade(s, 'meal', 'buy');
        expect(bought.resources.meal).toBe(TRADE_BUNDLE);
        expect(bought.resources.silver).toBe(100 - TRADE_PRICE.meal.buy);
        s.resources.meal = 95;
        expect(canTrade(s, 'meal', 'buy')).toBe(false);
        expect(trade(s, 'meal', 'buy')).toBe(s);
    });
});

describe('存檔', () => {
    it('保留研究進度、商隊、銀幣', () => {
        let s = colony();
        s.research.done.push('fertilizer');
        s = setResearch(s, 'greenhouse');
        s.research.progress.greenhouse = 12.5;
        s.resources.silver = 33;
        triggerEvent(s, 'caravan');
        const save = { version: SAVE_VERSION, rev: 1, lastTs: 0, state: s } as const;
        expect(parseSave(serializeSave(save))?.state).toEqual(s);
        const broken = structuredClone(save) as unknown as { state: { research: { current: string } } };
        broken.state.research.current = 'alchemy';
        expect(parseSave(JSON.stringify(broken))).toBeNull();
    });
});
