// 單一 tick 的模擬。線上與離線推算共用這一支，沒有第二套公式。
// 會直接改傳入的 state（advance 先 clone 再呼叫），不碰 React / DOM / 時鐘。
// 不變式：殖民者不會死。飽食歸零只會虛弱（不能工作），吃到東西就恢復；生病、受傷也只是不能工作。

import {
    BREAK_BELOW, BREAK_CHANCE, BREAK_HOURS, BUILDING_DEFS, COLLAPSE_BELOW, COLLAPSE_WAKE, CRAFT_WOOD, EFFECT_FARM,
    FERTILIZER_FARM, GREENHOUSE_WINTER_FARM, MASONRY_STONE, RESEARCH_DEFS, SEASON_FARM, STOVE_COOK, WOODCRAFT_WOOD,
    EAT_BEFORE_SLEEP, EAT_BELOW, FIELD_RATE, FOOD_DECAY, MEAL_FOOD,
    MOOD_HIGH, MOOD_HIGH_MULT, MOOD_LOW, MOOD_LOW_MULT, RAW_FOOD, REST_BED, REST_DECAY,
    REST_FLOOR, SLEEP_FROM, SLEEP_UNTIL, TICKS_PER_HOUR, WAKE_TO_EAT, WORK_RATE, WORKS,
    skillMultiplier,
    type BuildingId, type ResearchId, type WorkId,
} from './defs';
import { addThought, gainXp, moodColony, moodOf, pushLog, rand, relicWork, traitFactor } from './core';
import { resolveExpedition } from './expedition';
import { announceSeason, expireTimed, rollDailyEvent } from './events';
import { checkGoals } from './goals';
import { resolveRaid } from './raid';
import { limitOf, minuteOfDay, seasonOf, type Activity, type Colonist, type ColonyState } from './state';

export { moodOf, moodReasons, pushLog, type MoodReasonId } from './core';

const EPS = 1e-9;
const PRIORITY_ORDER = [1, 2, 3, 4] as const;

function moodMultiplier(mood: number): number {
    if (mood < MOOD_LOW) return MOOD_LOW_MULT;
    if (mood > MOOD_HIGH) return MOOD_HIGH_MULT;
    return 1;
}

export function canAfford(s: ColonyState, building: BuildingId): boolean {
    const cost = BUILDING_DEFS[building].cost;
    return Object.entries(cost).every(([res, n]) => s.resources[res as keyof typeof cost] >= (n ?? 0));
}

export const hasResearch = (s: ColonyState, id: ResearchId) => s.research.done.includes(id);

/** 這一季的農田倍率（研究溫室後冬天沒那麼慘） */
export function seasonFarm(s: ColonyState): number {
    const season = seasonOf(s.tick);
    return season === 'winter' && hasResearch(s, 'greenhouse') ? GREENHOUSE_WINTER_FARM : SEASON_FARM[season];
}

/** 目前的農田產能（每小時）：季節、肥料、豐收／寒流倍率 */
export function farmCapacity(s: ColonyState): number {
    const base = s.buildings.field * FIELD_RATE * seasonFarm(s) * (hasResearch(s, 'fertilizer') ? FERTILIZER_FARM : 1) * relicWork(s, 'farm');
    return s.effects.reduce((acc, e) => acc * EFFECT_FARM[e.id], base);
}

/** 研究帶來的工作產出倍率 */
function researchBonus(s: ColonyState, work: WorkId): number {
    if (work === 'cook' && hasResearch(s, 'stove')) return STOVE_COOK;
    if (work === 'wood' && hasResearch(s, 'woodcraft')) return WOODCRAFT_WOOD;
    if (work === 'stone' && hasResearch(s, 'masonry')) return MASONRY_STONE;
    return 1;
}

/** 研究工作：累積點數，夠了就完成，接著換排隊中的第一個（前置還沒好的先跳過）；沒有排隊就停 */
function tryResearch(s: ColonyState, output: number): boolean {
    const current = s.research.current;
    if (s.buildings.researchBench < 1 || current === null) return false;
    const progress = (s.research.progress[current] ?? 0) + output;
    s.research.progress[current] = progress;
    if (progress >= RESEARCH_DEFS[current].cost - EPS) {
        s.research.done.push(current);
        delete s.research.progress[current];
        pushLog(s, { kind: 'researchDone', research: current });
        const next = s.research.queue.find(id => !hasResearch(s, id) && (RESEARCH_DEFS[id].requires === undefined || hasResearch(s, RESEARCH_DEFS[id].requires)));
        s.research.queue = s.research.queue.filter(id => id !== next && !hasResearch(s, id));
        s.research.current = next ?? null;
    }
    return true;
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
        case 'craft': {
            if (s.buildings.workbench < 1) return false;
            const amount = Math.min(output, r.wood / CRAFT_WOOD, limitOf(s, 'silver') - r.silver);
            if (amount <= EPS) return false;
            r.wood -= amount * CRAFT_WOOD;
            r.silver += amount;
            return true;
        }
        case 'research':
            return tryResearch(s, output);
        case 'build':
            return tryBuild(s, output);
    }
}

function doWork(s: ColonyState, c: Colonist, ctx: TickCtx): Activity {
    const mult = moodMultiplier(moodOf(c, s.effects, moodColony(s))) * traitFactor(c, 'output');
    for (const p of PRIORITY_ORDER) {
        for (const work of WORKS) {
            if (c.priorities[work] !== p) continue;
            const output = (WORK_RATE[work] / TICKS_PER_HOUR) * skillMultiplier(c.skills[work].level) * mult * researchBonus(s, work) * (work === 'farm' ? 1 : relicWork(s, work));
            if (tryWork(s, work, output, ctx)) {
                gainXp(s, c, work);
                return { kind: 'work', work };
            }
        }
    }
    return { kind: 'idle' };
}

export function step(s: ColonyState): void {
    announceSeason(s);
    rollDailyEvent(s);
    resolveRaid(s);
    resolveExpedition(s);

    const tick = s.tick;
    const minute = minuteOfDay(tick);
    const night = minute >= SLEEP_FROM || minute < SLEEP_UNTIL;
    const hourStart = tick % TICKS_PER_HOUR === 0;
    const ctx: TickCtx = { farmLeft: farmCapacity(s) / TICKS_PER_HOUR };
    let bedsFree = s.buildings.bed - s.colonists.filter(c => c.sleep?.bed).length;

    for (const c of s.colonists) {
        // 遠征中：不在殖民地，需求凍結
        if (c.away) {
            c.activity = { kind: 'away' };
            continue;
        }
        // 需求
        const prevFood = c.food;
        c.food = Math.max(0, c.food - (FOOD_DECAY * traitFactor(c, 'hunger')) / TICKS_PER_HOUR);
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
        if (c.breakUntil === null && hourStart && moodOf(c, s.effects, moodColony(s)) < BREAK_BELOW && rand(s) < BREAK_CHANCE) {
            c.breakUntil = tick + BREAK_HOURS * TICKS_PER_HOUR;
            pushLog(s, { kind: 'breakStart', name: c.name });
        }

        // 吃（罷工、生病也照樣吃）
        if (eatFirst) {
            if (s.resources.meal >= 1) {
                s.resources.meal -= 1;
                c.food = Math.min(100, c.food + MEAL_FOOD);
                addThought(c, 'ateMeal', tick);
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
        if (c.sickUntil !== null) {
            c.activity = { kind: 'sick' };
            continue;
        }
        if (c.injuredUntil !== null) {
            c.activity = { kind: 'injured' };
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
    expireTimed(s);
    checkGoals(s);
}
