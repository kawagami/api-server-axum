import { describe, expect, it, vi } from 'vitest';
import { advance } from './advance';
import { canResearch, canTrade, setResearch, trade } from './actions';
import {
    BUILDING_DEFS, GOALS, CARAVAN_HOURS, CRAFT_COST, CRAFT_RESERVE, FIELD_RATE, GOODS_PRICE, GREENHOUSE_WINTER_FARM, SEASON_DAYS, TARGET_UNLIMITED, TICKS_PER_DAY,
    MAX_SKILL, TICKS_PER_HOUR, TRADE_BUNDLE, TRADE_PRICE, WORK_RATE, WORKS, type Priority, type WorkId,
} from './defs';
import { triggerEvent } from './events';
import { parseSave, serializeSave, SAVE_VERSION } from './save';
import { capFor, dayOf, newColony, seasonOf, type ColonyState } from './state';
import { craftReserve, farmCapacity } from './step';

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
    it('要有工作台；4 木材或石材換 1 貨品，只用超過倉庫一半的部分', () => {
        const none = advance(colony({ craft: 1 }), 1);
        expect(none.colonists[0].activity.kind).toBe('train');

        const s = colony({ craft: 1 });
        s.buildings.workbench = 1;
        s.resources.wood = 100;
        for (const c of s.colonists) c.skills.combat = { level: MAX_SKILL, xp: 0 }; // 練滿了才不會有人改去練武
        const after = advance(s, hours(1));
        // 3 人 × 每小時 WORK_RATE.craft 件
        expect(after.resources.goods).toBeCloseTo(3 * WORK_RATE.craft);
        expect(after.resources.wood).toBeCloseTo(100 - 3 * WORK_RATE.craft * CRAFT_COST);
        expect(after.resources.silver).toBe(0);

        // 做到只剩保留量就停
        const drained = advance(s, days(3));
        expect(drained.resources.wood).toBeCloseTo(100 * CRAFT_RESERVE);
        expect(drained.resources.goods).toBeCloseTo((100 - 100 * CRAFT_RESERVE) / CRAFT_COST);
        expect(advance(drained, hours(4)).resources.goods).toBeCloseTo(drained.resources.goods);
    });

    it('先用多出來比較多的那種料；佇列第一個建築要的量也會留著', () => {
        const s = colony({ craft: 1 });
        s.buildings.workbench = 1;
        s.resources.wood = 60;
        s.resources.stone = 90;
        const after = advance(s, 1);
        expect(after.resources.stone).toBeLessThan(90);
        expect(after.resources.wood).toBe(60);

        s.queue = [{ id: 1, building: 'workbench', progress: 0, started: false, blockedLogged: false }];
        expect(craftReserve(s, 'wood')).toBe(Math.max(100 * CRAFT_RESERVE, BUILDING_DEFS.workbench.cost.wood ?? 0));
    });

    it('貨品目標設 0 就不做', () => {
        const s = colony({ craft: 1 });
        s.buildings.workbench = 1;
        s.resources.wood = 100;
        s.targets.goods = 0;
        expect(advance(s, hours(1)).resources.goods).toBe(0);
        expect(colony().targets.goods).toBe(TARGET_UNLIMITED);
    });

    it('貨品、銀幣沒有上限（不佔倉庫）', () => {
        expect(capFor(colony(), 'silver')).toBe(Infinity);
        expect(capFor(colony(), 'goods')).toBe(Infinity);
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

    it('抵達時收購全部貨品，離開時再收一次停留期間做的（不滿 1 件留著）', () => {
        const s = colony({ craft: 1 });
        s.buildings.workbench = 1;
        s.resources.goods = 12.5;
        s.resources.wood = 100;
        triggerEvent(s, 'caravan');
        expect(s.resources.goods).toBeCloseTo(0.5);
        expect(s.resources.silver).toBe(12 * GOODS_PRICE);
        expect(s.log.at(-1)).toMatchObject({ kind: 'goodsSold', goods: 12, silver: 12 * GOODS_PRICE });

        const left = advance(s, hours(CARAVAN_HOURS));
        const sales = left.log.filter(e => e.kind === 'goodsSold');
        expect(sales).toHaveLength(2);
        expect(left.resources.goods).toBeLessThan(1);
        expect(left.resources.silver).toBe(sales.reduce((n, e) => n + (e.kind === 'goodsSold' ? e.silver : 0), 0));
    });

    it('沒有貨品就不寫收購日誌', () => {
        const s = colony();
        triggerEvent(s, 'caravan');
        expect(s.log.some(e => e.kind === 'goodsSold')).toBe(false);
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
