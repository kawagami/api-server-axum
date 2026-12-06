// 單一 tick 的模擬。線上與離線推算共用這一支，沒有第二套公式。
// 會直接改傳入的 state（advance 先 clone 再呼叫），不碰 React / DOM / 時鐘。
// 不變式：殖民者不會死。飽食歸零只會虛弱（不能工作），吃到東西就恢復。

import {
    BREAK_BELOW, BREAK_CHANCE, BREAK_HOURS, BUILDING_DEFS, COLLAPSE_BELOW, COLLAPSE_WAKE,
    EAT_BEFORE_SLEEP, EAT_BELOW, FIELD_RATE, FOOD_DECAY, HUNGRY_BELOW, HUNGRY_MOOD, LOG_LIMIT, MAX_SKILL, MEAL_FOOD,
    MOOD_BASE, MOOD_HIGH, MOOD_HIGH_MULT, MOOD_LOW, MOOD_LOW_MULT, RAW_FOOD, REST_BED, REST_DECAY,
    REST_FLOOR, SLEEP_FROM, SLEEP_UNTIL, STARVING_MOOD, THOUGHTS, TICKS_PER_HOUR, WAKE_TO_EAT, WORK_RATE, WORKS,
    skillMultiplier, xpToNext,
    type BuildingId, type ThoughtId, type WorkId,
} from './defs';
import { nextRandom } from './rng';
import { limitOf, minuteOfDay, type Activity, type Colonist, type ColonyState, type LogEntry } from './state';

const EPS = 1e-9;
const PRIORITY_ORDER = [1, 2, 3, 4] as const;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type LogInput = DistributiveOmit<LogEntry, 'seq' | 'tick'>;

export function pushLog(s: ColonyState, entry: LogInput): void {
    s.log.push({ ...entry, seq: ++s.logSeq, tick: s.tick } as LogEntry);
    if (s.log.length > LOG_LIMIT) s.log.splice(0, s.log.length - LOG_LIMIT);
}

function rand(s: ColonyState): number {
    const [next, value] = nextRandom(s.rng);
    s.rng = next;
    return value;
}

function addThought(c: Colonist, id: ThoughtId, tick: number): void {
    const until = tick + THOUGHTS[id].hours * TICKS_PER_HOUR;
    const existing = c.thoughts.find(t => t.id === id);
    if (existing) existing.until = until;
    else c.thoughts.push({ id, until });
}

export type MoodReasonId = ThoughtId | 'hungry' | 'starving';

/** 心情的組成（UI 顯示想法明細也用這支） */
export function moodReasons(c: Colonist): { id: MoodReasonId; mood: number }[] {
    const out: { id: MoodReasonId; mood: number }[] = c.thoughts.map(t => ({ id: t.id, mood: THOUGHTS[t.id].mood }));
    if (c.food < HUNGRY_BELOW) out.push({ id: 'hungry', mood: HUNGRY_MOOD });
    if (c.food <= 0) out.push({ id: 'starving', mood: STARVING_MOOD });
    return out;
}

export function moodOf(c: Colonist): number {
    const sum = moodReasons(c).reduce((acc, r) => acc + r.mood, MOOD_BASE);
    return Math.max(0, Math.min(100, sum));
}

function moodMultiplier(mood: number): number {
    if (mood < MOOD_LOW) return MOOD_LOW_MULT;
    if (mood > MOOD_HIGH) return MOOD_HIGH_MULT;
    return 1;
}

export function canAfford(s: ColonyState, building: BuildingId): boolean {
    const cost = BUILDING_DEFS[building].cost;
    return Object.entries(cost).every(([res, n]) => s.resources[res as keyof typeof cost] >= (n ?? 0));
}

function tryBuild(s: ColonyState, output: number): boolean {
    const job = s.queue[0];
    if (!job) return false;
    const def = BUILDING_DEFS[job.building];
    if (!job.started) {
        if (!canAfford(s, job.building)) {
            if (!job.blockedLogged) {
                job.blockedLogged = true;
                pushLog(s, { kind: 'buildBlocked', building: job.building });
            }
            return false;
        }
        for (const [res, n] of Object.entries(def.cost)) s.resources[res as keyof typeof def.cost] -= n ?? 0;
        job.started = true;
    }
    job.progress += output;
    if (job.progress >= def.work - EPS) {
        s.buildings[job.building] += 1;
        s.queue.shift();
        pushLog(s, { kind: 'built', building: job.building });
    }
    return true;
}

interface TickCtx {
    /** 這個 tick 農田還剩多少產能 */
    farmLeft: number;
}

/** 有事可做就做掉並回傳 true */
function tryWork(s: ColonyState, work: WorkId, output: number, ctx: TickCtx): boolean {
    const r = s.resources;
    switch (work) {
        case 'cook': {
            if (s.buildings.campfire < 1) return false;
            const amount = Math.min(output, r.rawFood, limitOf(s, 'meal') - r.meal);
            if (amount <= EPS) return false;
            r.rawFood -= amount;
            r.meal += amount;
            return true;
        }
        case 'farm': {
            const amount = Math.min(output, ctx.farmLeft, limitOf(s, 'rawFood') - r.rawFood);
            if (amount <= EPS) return false;
            ctx.farmLeft -= amount;
            r.rawFood += amount;
            return true;
        }
        case 'wood':
        case 'stone': {
            const amount = Math.min(output, limitOf(s, work) - r[work]);
            if (amount <= EPS) return false;
            r[work] += amount;
            return true;
        }
        case 'build':
            return tryBuild(s, output);
    }
}

function gainXp(s: ColonyState, c: Colonist, work: WorkId): void {
    const skill = c.skills[work];
    if (skill.level >= MAX_SKILL) return;
    skill.xp += 1;
    // xp 以「工作的 tick 數」計（整數，避免 1/6 累加的浮點誤差）
    if (skill.xp >= xpToNext(skill.level) * TICKS_PER_HOUR) {
        skill.xp = 0;
        skill.level += 1;
        pushLog(s, { kind: 'levelUp', name: c.name, work, level: skill.level });
    }
}

function doWork(s: ColonyState, c: Colonist, ctx: TickCtx): Activity {
    const mult = moodMultiplier(moodOf(c));
    for (const p of PRIORITY_ORDER) {
        for (const work of WORKS) {
            if (c.priorities[work] !== p) continue;
            const output = (WORK_RATE[work] / TICKS_PER_HOUR) * skillMultiplier(c.skills[work].level) * mult;
            if (tryWork(s, work, output, ctx)) {
                gainXp(s, c, work);
                return { kind: 'work', work };
            }
        }
    }
    return { kind: 'idle' };
}

export function step(s: ColonyState): void {
    const tick = s.tick;
    const minute = minuteOfDay(tick);
    const night = minute >= SLEEP_FROM || minute < SLEEP_UNTIL;
    const hourStart = tick % TICKS_PER_HOUR === 0;
    const ctx: TickCtx = { farmLeft: (s.buildings.field * FIELD_RATE) / TICKS_PER_HOUR };
    let bedsFree = s.buildings.bed - s.colonists.filter(c => c.sleep?.bed).length;

    for (const c of s.colonists) {
        // 需求
        const prevFood = c.food;
        c.food = Math.max(0, c.food - FOOD_DECAY / TICKS_PER_HOUR);
        if (prevFood > 0 && c.food <= 0) pushLog(s, { kind: 'weak', name: c.name });
        if (c.sleep) c.rest = Math.min(100, c.rest + (c.sleep.bed ? REST_BED : REST_FLOOR) / TICKS_PER_HOUR);
        else c.rest = Math.max(0, c.rest - REST_DECAY / TICKS_PER_HOUR);

        // 睡眠：夜裡睡到早上；白天累倒的睡到精力回來（碰到夜裡就一路睡到早上）；快餓昏了先起來吃
        const hasFood = s.resources.meal >= 1 || s.resources.rawFood >= 1;
        if (c.sleep) {
            const wake = (!night && (!c.sleep.collapsed || c.rest >= COLLAPSE_WAKE)) || (c.food < WAKE_TO_EAT && hasFood);
            if (wake) {
                if (c.sleep.bed) bedsFree++;
                else addThought(c, 'sleptFloor', tick);
                c.sleep = null;
            }
        }
        // 肚子餓又有東西吃就先吃再睡（累倒也一樣），否則睡著之後半夜就餓到歸零
        const eatFirst = hasFood && (c.food < EAT_BELOW || (night && c.food < EAT_BEFORE_SLEEP));
        if (!c.sleep && !eatFirst && (night || c.rest < COLLAPSE_BELOW)) {
            const bed = bedsFree > 0;
            if (bed) bedsFree--;
            c.sleep = { bed, collapsed: !night };
        }
        if (c.sleep) {
            c.activity = { kind: 'sleep' };
            continue;
        }

        // 罷工
        if (c.breakUntil !== null && tick >= c.breakUntil) {
            c.breakUntil = null;
            addThought(c, 'catharsis', tick);
            pushLog(s, { kind: 'breakEnd', name: c.name });
        }
        if (c.breakUntil === null && hourStart && moodOf(c) < BREAK_BELOW && rand(s) < BREAK_CHANCE) {
            c.breakUntil = tick + BREAK_HOURS * TICKS_PER_HOUR;
            pushLog(s, { kind: 'breakStart', name: c.name });
        }

        // 吃（罷工也照樣吃）
        if (eatFirst) {
            if (s.resources.meal >= 1) {
                s.resources.meal -= 1;
                c.food = Math.min(100, c.food + MEAL_FOOD);
                c.activity = { kind: 'eat' };
                continue;
            }
            if (s.resources.rawFood >= 1) {
                s.resources.rawFood -= 1;
                c.food = Math.min(100, c.food + RAW_FOOD);
                addThought(c, 'ateRaw', tick);
                c.activity = { kind: 'eat' };
                continue;
            }
        }

        if (c.food <= 0) {
            c.activity = { kind: 'weak' };
            continue;
        }
        if (c.breakUntil !== null) {
            c.activity = { kind: 'break' };
            continue;
        }
        c.activity = doWork(s, c, ctx);
    }

    s.tick = tick + 1;
    for (const c of s.colonists) {
        if (c.thoughts.length > 0) c.thoughts = c.thoughts.filter(t => t.until > s.tick);
    }
}
