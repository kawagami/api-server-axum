import { describe, expect, it, vi } from 'vitest';
import { advance } from './advance';
import { buyRelic, canBuyRelic, setExpeditionRepeat, setResearch, startExpedition, toggleResearchQueue } from './actions';
import { combatMultiplier, moodOf, relicWork } from './core';
import {
    EXPEDITION_DEFS, EXPEDITION_GUIDE_POWER, GOAL_REWARD, GOALS, RELIC_DUPLICATE_SILVER, RELIC_MAX, RELIC_MOOD, RELIC_PRICE, RELICS,
    RESEARCH_DEFS, TICKS_PER_DAY, TICKS_PER_HOUR, WORKS, type GoalId,
} from './defs';
import { triggerEvent } from './events';
import { canStartExpedition, expeditionChance, mealsFor } from './expedition';
import { canFight, defenseOf, powerOf } from './raid';
import { parseSave, serializeSave, SAVE_VERSION, type SaveFile } from './save';
import { newColony, type ColonyState } from './state';

// 事件關掉；遠征的危險度與受傷率可以從測試切換（null = 用原本的值）
const knob = vi.hoisted(() => ({ danger: null as number | null, injuryWon: null as number | null }));
vi.mock('./defs', async importOriginal => {
    const mod = await importOriginal<typeof import('./defs')>();
    const defs = Object.fromEntries(Object.entries(mod.EXPEDITION_DEFS).map(([id, def]) => [id, {
        ...def,
        get danger() { return knob.danger ?? def.danger; },
    }]));
    return {
        ...mod,
        EVENT_CHANCE: 0,
        EXPEDITION_DEFS: defs,
        get EXPEDITION_INJURY_WON() { return knob.injuryWon ?? mod.EXPEDITION_INJURY_WON; },
    };
});

const days = (n: number) => n * TICKS_PER_DAY;

/** 研究過偵察、料理 200 份、銀幣 100；戰鬥 5 級；沒人工作（只看遠征） */
function colony(): ColonyState {
    const s = newColony(1, ['甲', '乙', '丙', '丁']); // 開局 3 人
    s.goalsDone = [...GOALS];
    s.research.done = ['scouting'];
    s.resources.meal = 200;
    s.resources.silver = 100;
    s.buildings.storehouse = 3;
    s.buildings.bed = 3;
    for (const c of s.colonists) {
        c.traits = [];
        c.food = 100;
        c.skills.combat = { level: 5, xp: 0 };
        for (const w of WORKS) c.priorities[w] = 0;
    }
    return s;
}

/** 結果固定：danger 0 = 一定成功、極大 = 一定失敗 */
function withKnobs<T>(k: Partial<typeof knob>, fn: () => T): T {
    Object.assign(knob, k);
    try {
        return fn();
    } finally {
        knob.danger = null;
        knob.injuryWon = null;
    }
}

describe('出發條件', () => {
    it('要研究偵察、1–3 個能出門的人、料理夠、雇嚮導要付得起', () => {
        const s = colony();
        expect(canStartExpedition(s, 'near', [1], false)).toBe(true);
        expect(canStartExpedition({ ...s, research: { ...s.research, done: [] } }, 'near', [1], false)).toBe(false);
        expect(canStartExpedition(s, 'near', [], false)).toBe(false);
        expect(canStartExpedition(s, 'near', [1, 2, 3, 4], false)).toBe(false);
        expect(canStartExpedition(s, 'near', [1, 1], false)).toBe(false);
        expect(canStartExpedition(s, 'near', [99], false)).toBe(false);

        const sick = structuredClone(s);
        sick.colonists[0].sickUntil = 999;
        expect(canStartExpedition(sick, 'near', [1], false)).toBe(false);

        const hungry = structuredClone(s);
        hungry.resources.meal = mealsFor('deep', 3) - 1;
        expect(canStartExpedition(hungry, 'deep', [1, 2, 3], false)).toBe(false);

        const poor = structuredClone(s);
        poor.resources.silver = EXPEDITION_DEFS.deep.guide - 1;
        expect(canStartExpedition(poor, 'deep', [1], true)).toBe(false);
        expect(canStartExpedition(poor, 'deep', [1], false)).toBe(true);
    });

    it('嚮導加戰力；成功率跟襲擊同一個公式', () => {
        const s = colony();
        const team = s.colonists.slice(0, 2);
        const power = powerOf(s, team);
        expect(power).toBeCloseTo(2);
        const d = EXPEDITION_DEFS.far.danger;
        expect(expeditionChance(s, 'far', team, false)).toBeCloseTo(power ** 2 / (power ** 2 + d ** 2));
        const g = power + EXPEDITION_GUIDE_POWER;
        expect(expeditionChance(s, 'far', team, true)).toBeCloseTo(g ** 2 / (g ** 2 + d ** 2));
        expect(expeditionChance(s, 'far', [], true)).toBe(0);
    });
});

describe('出門期間', () => {
    it('扣乾糧與嚮導費；隊員不在家：不吃不工作、不算防禦', () => {
        const s = colony();
        const defenseBefore = defenseOf(s);
        const out = startExpedition(s, 'far', [1, 2], false, true);
        expect(out.resources.meal).toBe(200 - mealsFor('far', 2));
        expect(out.resources.silver).toBe(100 - EXPEDITION_DEFS.far.guide);
        expect(out.expedition).toMatchObject({ id: 'far', members: [1, 2], returnAt: s.tick + days(EXPEDITION_DEFS.far.days), guide: true });
        expect(out.log.at(-1)).toMatchObject({ kind: 'expeditionStart', expedition: 'far' });
        expect(out.colonists.filter(c => c.away).map(c => c.id)).toEqual([1, 2]);
        expect(canFight(out.colonists[0])).toBe(false);
        expect(defenseOf(out)).toBeCloseTo(defenseBefore / 3);
        // 不能再派第二隊
        expect(canStartExpedition(out, 'near', [3], false)).toBe(false);

        const later = advance(out, days(1));
        expect(later.colonists[0]).toMatchObject({ food: 100, activity: { kind: 'away' } });
        expect(later.colonists[2].food).toBeLessThan(100);
    });
});

describe('回來結算', () => {
    it('成功：帶回銀幣與遺物、戰鬥經驗，完成「第一次遠征」目標', () => {
        const s = colony();
        s.goalsDone = GOALS.filter(g => g !== 'expedition') as GoalId[];
        const out = startExpedition(s, 'deep', [1, 2, 3], false, false);
        const back = withKnobs({ danger: 0 }, () => advance(out, days(EXPEDITION_DEFS.deep.days) + 1));
        const ret = back.log.find(e => e.kind === 'expeditionReturn');
        expect(ret).toMatchObject({ success: true, again: false });
        if (ret?.kind !== 'expeditionReturn') throw new Error('no return');
        const [min, max] = EXPEDITION_DEFS.deep.silver;
        expect(ret.silver).toBeGreaterThanOrEqual(min);
        expect(ret.silver).toBeLessThanOrEqual(max);
        expect(ret.relics).toHaveLength(EXPEDITION_DEFS.deep.relics);
        expect(RELICS.reduce((a, r) => a + back.relics[r], 0)).toBe(EXPEDITION_DEFS.deep.relics);
        const reward = GOAL_REWARD.expedition.kind === 'resources' ? GOAL_REWARD.expedition.resources.silver ?? 0 : 0;
        expect(back.resources.silver).toBe(100 + ret.silver + reward);
        expect(back.expeditionsWon).toBe(1);
        expect(back.goalsDone).toContain('expedition');
        expect(back.expedition).toBeNull();
        expect(back.colonists.every(c => !c.away)).toBe(true);
        expect(back.colonists[0].skills.combat.xp).toBeGreaterThan(0);
    });

    it('失敗：空手而回，受傷名單跟實際受傷的人一致', () => {
        const out = startExpedition(colony(), 'near', [1, 2, 3], false, false);
        const back = withKnobs({ danger: 1e9 }, () => advance(out, days(2) + 1));
        const ret = back.log.find(e => e.kind === 'expeditionReturn');
        if (ret?.kind !== 'expeditionReturn') throw new Error('no return');
        expect(ret).toMatchObject({ success: false, silver: 0, relics: [] });
        expect(back.resources.silver).toBe(100);
        expect(back.colonists.filter(c => c.injuredUntil !== null).map(c => c.name).sort()).toEqual([...ret.injured].sort());
    });

    it('遺物收齊後，抽到的遺物改給銀幣', () => {
        const s = colony();
        for (const r of RELICS) s.relics[r] = RELIC_MAX;
        const out = startExpedition(s, 'deep', [1], false, false);
        const back = withKnobs({ danger: 0 }, () => advance(out, days(EXPEDITION_DEFS.deep.days) + 1));
        const ret = back.log.find(e => e.kind === 'expeditionReturn');
        if (ret?.kind !== 'expeditionReturn') throw new Error('no return');
        expect(ret.relics).toEqual([]);
        expect(ret.silver).toBeGreaterThanOrEqual(EXPEDITION_DEFS.deep.silver[0] + EXPEDITION_DEFS.deep.relics * RELIC_DUPLICATE_SILVER);
    });
});

describe('回來後再出發', () => {
    it('沒人受傷：回來當下就再出發（料理再扣一次）', () => {
        // 全員出門，家裡沒人吃料理
        const out = startExpedition(colony(), 'near', [1, 2, 3], true, false);
        const back = withKnobs({ danger: 0, injuryWon: 0 }, () => advance(out, days(2) + 1));
        expect(back.log.filter(e => e.kind === 'expeditionStart')).toHaveLength(2);
        expect(back.log.find(e => e.kind === 'expeditionReturn')).toMatchObject({ again: true });
        expect(back.expedition?.returnAt).toBeGreaterThan(back.tick);
        expect(back.resources.meal).toBe(200 - 2 * mealsFor('near', 3));
    });

    it('有人受傷：在家等，傷好了自動出發；在家等的時候可以解散', () => {
        const out = startExpedition(colony(), 'near', [1, 2], true, false);
        const back = withKnobs({ danger: 0, injuryWon: 1 }, () => advance(out, days(2) + 1));
        expect(back.expedition).toMatchObject({ returnAt: null, repeat: true });
        expect(back.colonists.slice(0, 2).every(c => c.injuredUntil !== null && !c.away)).toBe(true);

        expect(setExpeditionRepeat(back, false).expedition).toBeNull();

        const healed = withKnobs({ danger: 0, injuryWon: 1 }, () => advance(back, days(3) + 1));
        expect(healed.log.filter(e => e.kind === 'expeditionStart')).toHaveLength(2);
    });

    it('在外面時可以關掉再出發', () => {
        const out = startExpedition(colony(), 'near', [1], true, false);
        const off = setExpeditionRepeat(out, false);
        expect(off.expedition).toMatchObject({ repeat: false });
        expect(off.expedition?.returnAt).not.toBeNull();
    });
});

describe('遺物效果', () => {
    it('工作產出、戰力、心情', () => {
        const s = colony();
        s.relics.saw = 2;
        s.relics.armor = 3;
        s.relics.musicBox = 2;
        expect(relicWork(s, 'wood')).toBeCloseTo(1.2);
        expect(relicWork(s, 'stone')).toBe(1);
        expect(combatMultiplier(s)).toBeCloseTo(1.45);
        s.research.done.push('weapons');
        expect(combatMultiplier(s)).toBeCloseTo(1.45 * 1.5);
        const c = s.colonists[0];
        expect(moodOf(c, s.effects, { musicBox: 2 })).toBe(moodOf(c, s.effects) + 2 * RELIC_MOOD);
    });

    it('伐木的人產出照遺物加成', () => {
        const base = colony();
        base.colonists[0].priorities.wood = 1;
        base.resources.wood = 0;
        base.tick = 2 * TICKS_PER_HOUR; // 08:00，醒著
        const withSaw = structuredClone(base);
        withSaw.relics.saw = 3;
        const a = advance(base, 6).resources.wood;
        const b = advance(withSaw, 6).resources.wood;
        expect(b).toBeCloseTo(a * 1.3);
    });
});

describe('商隊賣遺物', () => {
    it('商隊帶一件還沒滿的遺物；買下扣銀幣、加一個，滿了就不能買', () => {
        const s = colony();
        s.resources.silver = 500;
        triggerEvent(s, 'caravan');
        const relic = s.caravan!.relic!;
        expect(RELICS).toContain(relic);
        expect(canBuyRelic(s)).toBe(true);
        const bought = buyRelic(s);
        expect(bought.relics[relic]).toBe(1);
        expect(bought.resources.silver).toBe(500 - RELIC_PRICE);
        expect(bought.caravan!.relic).toBeNull();
        expect(bought.log.at(-1)).toMatchObject({ kind: 'relicBought', relic });
        expect(canBuyRelic(bought)).toBe(false);

        const full = structuredClone(s);
        full.relics[relic] = RELIC_MAX;
        expect(canBuyRelic(full)).toBe(false);

        const all = colony();
        for (const r of RELICS) all.relics[r] = RELIC_MAX;
        triggerEvent(all, 'caravan');
        expect(all.caravan!.relic).toBeNull();
    });
});

describe('研究排隊', () => {
    it('做完接排隊中的下一個；前置還沒好的先跳過、留在佇列', () => {
        let s = colony();
        s.research.done = [];
        s.buildings.researchBench = 1;
        s.colonists[0].priorities.research = 1;
        s.colonists[0].skills.research = { level: 10, xp: 0 };
        s.tick = 2 * TICKS_PER_HOUR;
        s = toggleResearchQueue(s, 'stove'); // 沒在研究 → 直接開始
        expect(s.research.current).toBe('stove');
        s = toggleResearchQueue(s, 'greenhouse'); // 前置（肥料）還沒好
        s = toggleResearchQueue(s, 'fertilizer');
        expect(s.research.queue).toEqual(['greenhouse', 'fertilizer']);

        s.research.progress.stove = RESEARCH_DEFS.stove.cost - 0.01;
        s = advance(s, 1);
        expect(s.research.done).toEqual(['stove']);
        expect(s.research.current).toBe('fertilizer');
        expect(s.research.queue).toEqual(['greenhouse']);

        s.research.progress.fertilizer = RESEARCH_DEFS.fertilizer.cost - 0.01;
        s = advance(s, 1);
        expect(s.research.current).toBe('greenhouse');
        expect(s.research.queue).toEqual([]);
    });

    it('再按一次移出；直接選某項會把它從佇列拿掉', () => {
        let s = colony();
        s.research.done = [];
        s = setResearch(s, 'stove');
        s = toggleResearchQueue(s, 'masonry');
        s = toggleResearchQueue(s, 'medicine');
        expect(toggleResearchQueue(s, 'masonry').research.queue).toEqual(['medicine']);
        const picked = setResearch(s, 'medicine');
        expect(picked.research).toMatchObject({ current: 'medicine', queue: ['masonry'] });
        // 研究中的、做完的按了沒反應
        expect(toggleResearchQueue(s, 'stove')).toBe(s);
    });
});

describe('存檔', () => {
    it('遠征、遺物、研究佇列、商隊遺物都存得回來；遺物數量超過上限視為壞檔', () => {
        const s = startExpedition(colony(), 'far', [1, 2], true, true);
        s.relics.loom = 2;
        s.research.queue = ['medicine'];
        s.caravan = { until: s.tick + 10, recruited: false, relic: 'seeds' };
        const save: SaveFile = { version: SAVE_VERSION, rev: 1, lastTs: 0, state: s };
        expect(parseSave(serializeSave(save))?.state).toEqual(s);

        const waiting = structuredClone(save);
        waiting.state.expedition!.returnAt = null;
        expect(parseSave(serializeSave(waiting))).not.toBeNull();

        const broken = structuredClone(save);
        broken.state.relics.loom = RELIC_MAX + 1;
        expect(parseSave(serializeSave(broken))).toBeNull();
    });
});
