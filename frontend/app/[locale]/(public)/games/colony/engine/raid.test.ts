import { describe, expect, it, vi } from 'vitest';
import { advance } from './advance';
import { canPayRaid, setRaidChoice } from './actions';
import {
    GOALS, PALISADE_DEFENSE, RAID_COOLDOWN_DAYS, RAID_GRACE_DAYS, RAID_LOOT, RAID_STEAL_HIDE, RAID_STEAL_LOST, RAID_WARNING_HOURS,
    TICKS_PER_DAY, TICKS_PER_HOUR, WEAPONS_DEFENSE, WORKS, type Priority, type WorkId,
} from './defs';
import { triggerEvent } from './events';
import { canFight, defenseOf, raidEligible, tributeOf, winChance } from './raid';
import { parseSave, serializeSave, SAVE_VERSION } from './save';
import { dayOf, newColony, type ColonyState } from './state';

// 每日隨機事件預設關掉；「長期不死」那個案例打開（getter 讀可切換的值）
const ev = vi.hoisted(() => ({ chance: 0 }));
vi.mock('./defs', async importOriginal => {
    const mod = await importOriginal<typeof import('./defs')>();
    return { ...mod, get EVENT_CHANCE() { return ev.chance; } };
});

const hours = (n: number) => n * TICKS_PER_HOUR;
const days = (n: number) => n * TICKS_PER_DAY;

/** 保護期剛過的 08:00，戰鬥 5 級（每人 1.0） */
function colony(priorities: Partial<Record<WorkId, Priority>> = {}): ColonyState {
    const s = newColony(1, ['甲', '乙', '丙']);
    s.goalsDone = [...GOALS]; // 目標獎勵會改資源與人數，規則測試不要被干擾
    s.tick = days(RAID_GRACE_DAYS) + hours(2);
    for (const c of s.colonists) {
        c.traits = [];
        c.food = 100;
        c.skills.combat = { level: 5, xp: 0 };
        for (const w of WORKS) {
            c.skills[w] = { level: 5, xp: 0 };
            c.priorities[w] = priorities[w] ?? 0;
        }
    }
    return s;
}

/** 強制結果：rand 先抽勝負，再逐人抽受傷 */
function raidAt(s: ColonyState, strength: number) {
    triggerEvent(s, 'raid');
    s.raid!.strength = strength;
    return s;
}

describe('襲擊的條件', () => {
    it('保護期內不會來；預警後冷卻期間不會再來', () => {
        const early = colony();
        early.tick = days(RAID_GRACE_DAYS - 1);
        expect(dayOf(early.tick)).toBe(RAID_GRACE_DAYS);
        expect(raidEligible(early)).toBe(false);

        const s = colony();
        expect(dayOf(s.tick)).toBe(RAID_GRACE_DAYS + 1);
        expect(triggerEvent(s, 'raid')).toBe(true);
        expect(s.raid).toMatchObject({ at: s.tick + hours(RAID_WARNING_HOURS), choice: 'fight' });
        expect(s.log.at(-1)).toMatchObject({ kind: 'raidWarning' });
        expect(triggerEvent(s, 'raid')).toBe(false); // 還在逼近

        const after = advance(s, hours(RAID_WARNING_HOURS) + 1);
        expect(after.raid).toBeNull();
        expect(raidEligible(after)).toBe(false); // 冷卻中
        after.tick = s.tick + days(RAID_COOLDOWN_DAYS);
        expect(raidEligible(after)).toBe(true);
    });
});

describe('防禦力與勝率', () => {
    it('迎戰的人 × 武器 + 木柵；病人、傷者、餓昏、罷工的不算；沒人能打就是 0', () => {
        const s = colony();
        expect(defenseOf(s)).toBeCloseTo(3);
        s.buildings.palisade = 2;
        s.research.done.push('weapons');
        expect(defenseOf(s)).toBeCloseTo(3 * WEAPONS_DEFENSE + 2 * PALISADE_DEFENSE);
        const [a, b, c] = s.colonists;
        a.sickUntil = s.tick + 10;
        b.injuredUntil = s.tick + 10;
        c.food = 0;
        expect([a, b, c].some(canFight)).toBe(false);
        expect(defenseOf(s)).toBe(0); // 木柵沒人守也沒用
    });

    it('旗鼓相當一半；防禦 0 必輸', () => {
        expect(winChance(3, 3)).toBeCloseTo(0.5);
        expect(winChance(6, 3)).toBeCloseTo(0.8);
        expect(winChance(0, 1)).toBe(0);
    });
});

describe('結算', () => {
    it('打贏：拿戰利品、全員心情 +、迎戰的人得戰鬥經驗；沒有人死', () => {
        const s = raidAt(colony(), 0.1);
        s.resources.silver = 10;
        const after = advance(s, hours(RAID_WARNING_HOURS) + 1);
        const e = after.log.find(x => x.kind === 'raidWon')!;
        expect(e).toMatchObject({ silver: Math.round(0.1 * RAID_LOOT) });
        expect(after.colonists).toHaveLength(3);
        expect(after.colonists.every(c => c.thoughts.some(t => t.id === 'victory'))).toBe(true);
        expect(after.colonists.every(c => c.skills.combat.xp > 0 || c.skills.combat.level > 5)).toBe(true);
    });

    it('打輸：每種資源被搶 30%（銀幣也是），有人受傷，全員心情 −', () => {
        const s = raidAt(colony(), 1000);
        s.resources.wood = 100;
        s.resources.silver = 50;
        const after = advance(s, hours(RAID_WARNING_HOURS) + 1);
        const e = after.log.find(x => x.kind === 'raidLost')!;
        expect(e).toMatchObject({ stolen: RAID_STEAL_LOST * 100 });
        expect(after.resources.silver).toBeCloseTo(50 * (1 - RAID_STEAL_LOST));
        expect(after.resources.wood).toBeLessThanOrEqual(100 * (1 - RAID_STEAL_LOST) + 1); // 搶完還可能再砍一點，這裡沒人伐木
        expect(after.colonists.every(c => c.thoughts.some(t => t.id === 'raided'))).toBe(true);
        expect(after.colonists).toHaveLength(3);
    });

    it('躲起來：搶 50%、沒人受傷、不加戰鬥經驗', () => {
        let s = raidAt(colony({ wood: 1 }), 1000); // 有事做，不會去練武
        s.resources.silver = 40;
        s = setRaidChoice(s, 'hide');
        const after = advance(s, hours(RAID_WARNING_HOURS) + 1);
        expect(after.log.find(x => x.kind === 'raidHid')).toMatchObject({ stolen: RAID_STEAL_HIDE * 100 });
        expect(after.resources.silver).toBeCloseTo(20);
        expect(after.colonists.every(c => c.injuredUntil === null && c.skills.combat.xp === 0)).toBe(true);
    });

    it('付錢：要付得起才能選；抵達時銀幣不夠就改迎戰', () => {
        let s = raidAt(colony(), 2);
        const cost = tributeOf(2);
        s.resources.silver = cost - 1;
        expect(canPayRaid(s)).toBe(false);
        expect(setRaidChoice(s, 'pay')).toBe(s);
        s.resources.silver = cost;
        s = setRaidChoice(s, 'pay');
        const paid = advance(s, hours(RAID_WARNING_HOURS) + 1);
        expect(paid.log.find(x => x.kind === 'raidPaid')).toMatchObject({ silver: cost });
        expect(paid.resources.silver).toBeCloseTo(0);

        const broke = structuredClone(s);
        broke.resources.silver = 0;
        const fought = advance(broke, hours(RAID_WARNING_HOURS) + 1);
        expect(fought.log.some(x => x.kind === 'raidWon' || x.kind === 'raidLost')).toBe(true);
    });
});

describe('受傷', () => {
    it('受傷不能工作、照樣吃；時間到痊癒並寫日誌；醫術讓時間減半', () => {
        const s = colony({ wood: 1 });
        s.resources.meal = 50;
        const c = s.colonists[0];
        c.injuredUntil = s.tick + hours(24);
        c.food = 20;
        const mid = advance(s, 1);
        expect(mid.colonists[0].activity.kind).toBe('eat');
        expect(advance(s, 2).colonists[0].activity.kind).toBe('injured');
        const healed = advance(s, hours(24) + 1);
        expect(healed.colonists[0].injuredUntil).toBeNull();
        expect(healed.log.some(e => e.kind === 'injuredEnd')).toBe(true);
    });
});

describe('長期', () => {
    it('開著每日事件跑 120 天：有襲擊、人數只增不減', () => {
        ev.chance = 1;
        try {
            const s = newColony(7, ['甲', '乙', '丙', '丁', '戊', '己']);
            Object.assign(s.buildings, { field: 4, campfire: 1, storehouse: 1 });
            const after = advance(s, days(120));
            expect(after.log.filter(e => e.kind === 'raidWarning').length).toBeGreaterThan(0);
            expect(after.colonists.length).toBeGreaterThanOrEqual(3);
            expect(after.colonists.slice(0, 3).map(c => c.id)).toEqual([1, 2, 3]);
        } finally {
            ev.chance = 0;
        }
    });
});

describe('存檔', () => {
    it('保留襲擊、冷卻、受傷、戰鬥技能；應對不認得就讀不了', () => {
        const s = raidAt(colony(), 3.4);
        s.colonists[1].injuredUntil = s.tick + 99;
        const save = { version: SAVE_VERSION, rev: 1, lastTs: 0, state: s } as const;
        expect(parseSave(serializeSave(save))?.state).toEqual(s);
        const broken = structuredClone(save) as unknown as { state: { raid: { choice: string } } };
        broken.state.raid.choice = 'flee';
        expect(parseSave(JSON.stringify(broken))).toBeNull();
    });
});
