import { describe, expect, it, vi } from 'vitest';
import { advance } from './advance';
import { canEnqueue, canRecruit, recruit } from './actions';
import { BELL_TOWER_MOOD, GOALS, MAX_COLONISTS, RECRUIT_PRICE, WANDERER_FALLBACK_SILVER } from './defs';
import { moodOf } from './core';
import { triggerEvent } from './events';
import { goalProgress, pendingGoals } from './goals';

const currentGoal = (s: ColonyState) => pendingGoals(s)[0] ?? null;
import { parseSave, serializeSave, SAVE_VERSION } from './save';
import { newColony, type ColonyState } from './state';

vi.mock('./defs', async importOriginal => ({ ...(await importOriginal<typeof import('./defs')>()), EVENT_CHANCE: 0 }));

const NAMES = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
function colony(): ColonyState {
    const s = newColony(1, NAMES);
    for (const c of s.colonists) c.traits = [];
    return s;
}

describe('目標', () => {
    it('從蓋營火開始；達成就寫日誌、給獎勵、換下一個', () => {
        const s = colony();
        expect(currentGoal(s)).toBe('campfire');
        expect(goalProgress(s, 'campfire')).toEqual({ n: 0, of: 1 });
        s.buildings.campfire = 1;
        const wood = s.resources.wood;
        const after = advance(s, 1);
        expect(after.log.some(e => e.kind === 'goalDone' && e.goal === 'campfire')).toBe(true);
        expect(after.resources.wood).toBeGreaterThanOrEqual(wood + 30 - 1); // 這一 tick 可能有人拿木材蓋東西
        expect(currentGoal(after)).toBe('beds');
    });

    it('不用照順序：同時達成的一起完成；3 張床的獎勵是一位新夥伴', () => {
        const s = colony();
        Object.assign(s.buildings, { campfire: 1, bed: 3, workbench: 1 });
        const after = advance(s, 1);
        expect(after.goalsDone).toEqual(['campfire', 'beds', 'workbench']);
        expect(currentGoal(after)).toBe('storehouse');
        expect(after.colonists).toHaveLength(4);
        expect(after.log.some(e => e.kind === 'wanderer')).toBe(true);
    });

    it('人數滿了，新夥伴獎勵改成銀幣', () => {
        const s = colony();
        while (s.colonists.length < MAX_COLONISTS) triggerEvent(s, 'wanderer');
        Object.assign(s.buildings, { campfire: 1, bed: 3 });
        const silver = s.resources.silver;
        const after = advance(s, 1);
        expect(after.colonists).toHaveLength(MAX_COLONISTS);
        expect(after.resources.silver).toBeCloseTo(silver + WANDERER_FALLBACK_SILVER);
    });

    it('資源獎勵不超過倉庫上限', () => {
        const s = colony();
        s.buildings.campfire = 1;
        s.resources.wood = 95;
        expect(advance(s, 1).resources.wood).toBeLessThanOrEqual(100);
    });

    it('全部完成後 currentGoal 是 null', () => {
        const s = colony();
        s.goalsDone = [...GOALS];
        expect(currentGoal(s)).toBeNull();
        expect(() => advance(s, 10)).not.toThrow();
    });
});

describe('商隊招募', () => {
    it('要有商隊、付得起、這次還沒招募過、人數沒滿', () => {
        const s = colony();
        s.resources.silver = RECRUIT_PRICE;
        expect(canRecruit(s)).toBe(false);
        triggerEvent(s, 'caravan');
        expect(canRecruit(s)).toBe(true);
        const after = recruit(s);
        expect(after.colonists).toHaveLength(4);
        expect(after.resources.silver).toBe(0);
        expect(after.log.at(-1)).toMatchObject({ kind: 'recruited' });
        after.resources.silver = 999;
        expect(canRecruit(after)).toBe(false); // 一次停留一人
        expect(recruit(after)).toBe(after);
    });
});

describe('鐘樓', () => {
    it('研究石工後才能蓋；每層所有人心情 +2', () => {
        const s = colony();
        expect(canEnqueue(s, 'bellTower')).toBe(false);
        s.research.done.push('masonry');
        expect(canEnqueue(s, 'bellTower')).toBe(true);
        const c = s.colonists[0];
        const base = moodOf(c, s.effects);
        expect(moodOf(c, s.effects, { bellTower: 3 })).toBe(base + 3 * BELL_TOWER_MOOD);
    });
});

describe('存檔', () => {
    it('保留目標進度、擊退次數、商隊招募狀態', () => {
        const s = colony();
        s.goalsDone = ['campfire', 'raid'];
        s.raidsRepelled = 2;
        triggerEvent(s, 'caravan');
        s.caravan!.recruited = true;
        const save = { version: SAVE_VERSION, rev: 1, lastTs: 0, state: s } as const;
        expect(parseSave(serializeSave(save))?.state).toEqual(s);
    });
});
