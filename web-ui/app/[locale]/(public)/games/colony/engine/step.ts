// 單一 tick 的模擬。線上與離線推算共用這一支，沒有第二套公式。
// 會直接改傳入的 state（advance 先 clone 再呼叫），不碰 React / DOM / 時鐘。
// 不變式：殖民者不會死。飽食歸零只會虛弱（不能工作），吃到東西就恢復；生病、受傷也只是不能工作。

import {
    BREAK_BELOW, BREAK_CHANCE, BREAK_HOURS, BUILDING_DEFS, COLLAPSE_BELOW, COLLAPSE_WAKE, CRAFT_COST, CRAFT_RESERVE, EFFECT_FARM,
    FERTILIZER_FARM, GREENHOUSE_WINTER_FARM, MASONRY_STONE, RESEARCH_DEFS, SEASON_FARM, STOVE_COOK, WOODCRAFT_WOOD,
    EAT_BEFORE_SLEEP, EAT_BELOW, FIELD_RATE, FOOD_COMFORT_DAYS, FOOD_COMFORT_DAYS_AUTUMN, FOOD_DECAY, MEAL_FOOD,
    MOOD_HIGH, MOOD_HIGH_MULT, MOOD_LOW, MOOD_LOW_MULT, RAW_FOOD, REST_BED, REST_DECAY,
    MAX_SKILL, PERK_DILIGENCE, REST_FLOOR, SLEEP_FROM, SLEEP_UNTIL, TICKS_PER_DAY, TRAIN_XP, TICKS_PER_HOUR, WAKE_TO_EAT, WEAK_FARM_MULT, WORK_RATE, WORKS,
    skillMultiplier,
    type BuildingId, type ResearchId, type SeasonId, type WorkId,
} from './defs';
import { addThought, gainXp, moodColony, moodOf, pushLog, rand, relicWork, traitFactor } from './core';
import { resolveExpedition } from './expedition';
import { announceSeason, expireTimed, rollDailyEvent } from './events';
import { checkGoals } from './goals';
import { resolveRaid } from './raid';
import { capOf, limitOf, minuteOfDay, seasonOf, type Activity, type Colonist, type ColonyState } from './state';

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
export function seasonFarm(s: ColonyState, season: SeasonId = seasonOf(s.tick)): number {
    return season === 'winter' && hasResearch(s, 'greenhouse') ? GREENHOUSE_WINTER_FARM : SEASON_FARM[season];
}

/** 傳承加成「勤奮」：所有工作產出與農田產能的倍率 */
const diligence = (s: ColonyState) => 1 + s.legacy.perks.diligence * PERK_DILIGENCE;

/** 某一季的農田產能（每小時，不含豐收／寒流）：田數、季節、肥料、遺物、傳承 */
function farmBase(s: ColonyState, season: SeasonId): number {
    return s.buildings.field * FIELD_RATE * seasonFarm(s, season) * (hasResearch(s, 'fertilizer') ? FERTILIZER_FARM : 1) * relicWork(s, 'farm') * diligence(s);
}

/** 目前的農田產能（每小時）：季節、肥料、豐收／寒流倍率 */
export function farmCapacity(s: ColonyState): number {
    return s.effects.reduce((acc, e) => acc * EFFECT_FARM[e.id], farmBase(s, seasonOf(s.tick)));
}

export interface FoodOutlook {
    /** 在家的人每天吃掉的飽食度 */
    need: number;
    /** 農田現在每天最多能產出的飽食度（生食換算；實際還要有人種） */
    grow: number;
    /** 冬天每天最多能產出的飽食度 */
    growWinter: number;
    /** 存糧（生食＋料理換算成飽食度） */
    stock: number;
    /** 存糧照目前產能還能撐幾天；產能夠吃是 Infinity */
    daysLeft: number;
    /** 在家的人都不種田 */
    noFarmer: boolean;
    /** 餓到虛弱的人數 */
    weak: number;
}

/** 糧食預估（畫面上的警告用；只是估算，不影響模擬） */
export function foodOutlook(s: ColonyState): FoodOutlook {
    const home = s.colonists.filter(c => !c.away);
    const need = home.reduce((acc, c) => acc + FOOD_DECAY * traitFactor(c, 'hunger'), 0) * 24;
    const perDay = (perHour: number) => perHour * (TICKS_PER_DAY / TICKS_PER_HOUR) * RAW_FOOD;
    const grow = perDay(farmCapacity(s));
    const stock = s.resources.rawFood * RAW_FOOD + s.resources.meal * MEAL_FOOD;
    return {
        need,
        grow,
        growWinter: perDay(farmBase(s, 'winter')),
        stock,
        daysLeft: grow >= need ? Infinity : stock / (need - grow),
        noFarmer: home.length > 0 && home.every(c => c.priorities.farm === 0),
        weak: home.filter(c => c.food <= 0).length,
    };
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
    /** 這個 tick 的工作順序（同優先度時前面的先做） */
    order: readonly WorkId[];
    /** 這個 tick 每種工作已經有幾個人在做 */
    workers: Partial<Record<WorkId, number>>;
    /** 同一種工作先只排到這麼多人（能上工人數的一半，無條件進位），其餘的人先找同優先度的別的事 */
    crew: number;
    /** 這個 tick 有幾個人放下工藝去練武（最多 crew 人） */
    trainers: number;
}

/**
 * 這個 tick 同優先度的工作順序（「工作」分頁的欄位順序是 WORKS，實際做的順序會自動調整）：
 * 烹飪 → 建造 → 種田 → 佇列第一個建築缺的建材 → 研究 → 其餘伐木／採石 → 工藝。
 * 也就是「蓋東西缺什麼先採什麼，不缺就做研究，最後才囤貨」—— 不然開局大家都在囤木材，研究台蓋好也沒人研究。
 * 另外存糧夠吃 FOOD_COMFORT_DAYS 天時種田排到伐木／採石之後、工藝之前：不會有人一直種到倉庫滿，
 * 但也不會排在永遠有事做的工藝後面（那樣存糧會一直壓在 FOOD_COMFORT_DAYS 天的邊緣）。
 */
function workOrder(s: ColonyState): readonly WorkId[] {
    const job = s.queue[0];
    const cost = job && !job.started ? BUILDING_DEFS[job.building].cost : {};
    const gather = (['wood', 'stone'] as const);
    const short = gather.filter(res => s.resources[res] < (cost[res] ?? 0));
    const order: WorkId[] = ['cook', 'build', 'farm', ...short, 'research', ...gather.filter(r => !short.includes(r)), 'craft'];
    const comfort = seasonOf(s.tick) === 'autumn' ? FOOD_COMFORT_DAYS_AUTUMN : FOOD_COMFORT_DAYS;
    const home = s.colonists.filter(c => !c.away).length;
    const stock = s.resources.rawFood * RAW_FOOD + s.resources.meal * MEAL_FOOD;
    if (stock < home * FOOD_DECAY * 24 * comfort) return order;
    const rest = order.filter(w => w !== 'farm' && w !== 'craft');
    return [...rest, 'farm', 'craft'];
}

/** 工藝不會動到的木材／石材：倉庫上限的 CRAFT_RESERVE，或佇列第一個還沒開工的建築要的量（取大的） */
export function craftReserve(s: ColonyState, res: 'wood' | 'stone'): number {
    const job = s.queue[0];
    const need = job && !job.started ? BUILDING_DEFS[job.building].cost[res] ?? 0 : 0;
    return Math.max(capOf(s) * CRAFT_RESERVE, need);
}

/** 工藝用哪一種料：多出來（超過保留量）比較多的那個；都沒有多就沒事做 */
function craftSource(s: ColonyState): { res: 'wood' | 'stone'; surplus: number } | null {
    const [a, b] = (['wood', 'stone'] as const).map(res => ({ res, surplus: s.resources[res] - craftReserve(s, res) }));
    const best = a.surplus >= b.surplus ? a : b;
    return best.surplus > EPS ? best : null;
}

/** 工藝現在有沒有事做（有工作台、有多出來的料、貨品還沒到目標） */
function canCraft(s: ColonyState): boolean {
    return s.buildings.workbench > 0 && craftSource(s) !== null && s.resources.goods < limitOf(s, 'goods') - EPS;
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
            const src = craftSource(s);
            if (!src) return false;
            const amount = Math.min(output, src.surplus / CRAFT_COST, limitOf(s, 'goods') - r.goods);
            if (amount <= EPS) return false;
            r[src.res] -= amount * CRAFT_COST;
            r.goods += amount;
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
    // 同優先度內先挑還沒排滿的工作，都滿了才去擠：大家分頭做事，不會整群人一起砍樹；
    // 有事做就不會閒著，優先度也照玩家設的（不會因為人滿跳去做低優先度的事）
    for (const p of PRIORITY_ORDER) {
        for (const crowded of [false, true]) {
            for (const work of ctx.order) {
                if (c.priorities[work] !== p) continue;
                const n = ctx.workers[work] ?? 0;
                if (!crowded && n >= ctx.crew) continue;
                // 工藝永遠有事做，不讓一點空檔就沒人練武了（後期襲擊會一直輸）：
                // 戰鬥還沒練滿的人輪到工藝時改去練，但同時最多 crew 人（一半），其他人照做工藝
                if (work === 'craft' && c.skills.combat.level < MAX_SKILL && ctx.trainers < ctx.crew && canCraft(s)) {
                    ctx.trainers += 1;
                    gainXp(s, c, 'combat', TRAIN_XP);
                    return { kind: 'train' };
                }
                const output = (WORK_RATE[work] / TICKS_PER_HOUR) * skillMultiplier(c.skills[work].level) * mult * researchBonus(s, work) * (work === 'farm' ? 1 : relicWork(s, work) * diligence(s));
                if (tryWork(s, work, output, ctx)) {
                    ctx.workers[work] = n + 1;
                    gainXp(s, c, work);
                    return { kind: 'work', work };
                }
            }
        }
    }
    // 沒事做就練武：資源都到上限、佇列空了，閒著的時間還是會變強（襲擊、遠征用得到）；
    // 戰鬥練滿了就老實顯示閒晃，不然畫面上「練武」看起來還在變強
    if (c.skills.combat.level >= MAX_SKILL) return { kind: 'idle' };
    gainXp(s, c, 'combat', TRAIN_XP);
    return { kind: 'train' };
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
    // 能上工的人：在家、沒生病、沒受傷、沒罷工（睡覺、吃飯是這個 tick 才決定的，不算進來）
    const able = s.colonists.filter(c => !c.away && !(c.sickUntil !== null && c.sickUntil > tick) && !(c.injuredUntil !== null && c.injuredUntil > tick) && !(c.breakUntil !== null && c.breakUntil > tick)).length;
    const ctx: TickCtx = { farmLeft: farmCapacity(s) / TICKS_PER_HOUR, order: workOrder(s), workers: {}, crew: Math.max(1, Math.ceil(able / 2)), trainers: 0 };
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
            // 餓昏了還是會勉強去種田（不看優先度、效率減半），否則全員虛弱時沒人種田，春天來了也爬不起來
            const output = (WORK_RATE.farm / TICKS_PER_HOUR) * skillMultiplier(c.skills.farm.level) * WEAK_FARM_MULT;
            if (tryWork(s, 'farm', output, ctx)) gainXp(s, c, 'farm');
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
