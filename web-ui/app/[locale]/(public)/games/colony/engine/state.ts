// 殖民地狀態的型別與開局。整份狀態是純 JSON（存檔直接 JSON.stringify）。

import {
    BUILDINGS, DEFAULT_PRIORITY, MAX_SKILL, PERK_SETTLER_FOOD, PERK_STORAGE, PERK_SUPPLIES, PERKS, RELIC_MAX, RELICS, RESOURCES, SECOND_TRAIT_CHANCE, START_BUILDINGS, START_COLONISTS,
    START_FOOD, START_MINUTE, START_RESOURCES, START_REST, START_SKILL_MAX, BASE_CAP, STOREHOUSE_CAP,
    MINUTES_PER_TICK, SEASON_DAYS, SEASONS, SKILLS, TARGET_UNLIMITED, TRAIT_CONFLICTS, TRAITS, UNCAPPED, WORKS,
    type BuildingId, type EffectId, type ExpeditionId, type GoalId, type PerkId, type Priority, type RaidChoice, type RelicId, type ResearchId, type ResourceId, type SeasonId, type SkillId, type ThoughtId,
    type TraitId, type WorkId,
} from './defs';
import { nextRandom } from './rng';

export interface Skill {
    level: number;
    /** 往下一級累積的經驗值，單位是「工作的 tick 數」（好學會一次加 1.5） */
    xp: number;
}

export interface Thought {
    id: ThoughtId;
    /** 到這個 tick（不含）為止有效 */
    until: number;
}

export type Activity =
    | { kind: 'work'; work: WorkId }
    | { kind: 'eat' }
    | { kind: 'sleep' }
    | { kind: 'idle' }
    /** 沒事做，練武（累積戰鬥經驗） */
    | { kind: 'train' }
    | { kind: 'break' }
    | { kind: 'weak' }
    | { kind: 'sick' }
    | { kind: 'injured' }
    | { kind: 'away' };

export interface Colonist {
    id: number;
    name: string;
    traits: TraitId[];
    skills: Record<SkillId, Skill>;
    priorities: Record<WorkId, Priority>;
    /** 0–100 */
    food: number;
    /** 0–100 */
    rest: number;
    thoughts: Thought[];
    activity: Activity;
    /** 睡著時：null = 醒著；bed = 這次睡在床上；collapsed = 白天累倒 */
    sleep: { bed: boolean; collapsed: boolean } | null;
    /** 罷工到這個 tick（不含）為止；null = 沒在罷工 */
    breakUntil: number | null;
    /** 生病到這個 tick（不含）為止；null = 健康 */
    sickUntil: number | null;
    /** 受傷到這個 tick（不含）為止；null = 沒受傷 */
    injuredUntil: number | null;
    /** 遠征中（不在殖民地：不吃不睡不工作，也不能迎戰） */
    away: boolean;
}

export interface BuildJob {
    id: number;
    building: BuildingId;
    /** 已完成的工時 */
    progress: number;
    /** 已扣材料 */
    started: boolean;
    /** 已寫過「材料不夠」日誌（避免每 tick 洗版） */
    blockedLogged: boolean;
}

/** 持續型事件（豐收、寒流） */
export interface Effect {
    id: EffectId;
    /** 到這個 tick（不含）為止 */
    until: number;
}

/** 日誌只存代碼與參數，文字由 UI 依語系翻譯（引擎不輸出文字） */
export type LogEntry = { seq: number; tick: number } & (
    | { kind: 'founded'; names: string[] }
    | { kind: 'built'; building: BuildingId }
    | { kind: 'buildBlocked'; building: BuildingId }
    | { kind: 'levelUp'; name: string; skill: SkillId; level: number }
    | { kind: 'breakStart'; name: string }
    | { kind: 'breakEnd'; name: string }
    | { kind: 'weak'; name: string }
    | { kind: 'wanderer'; name: string }
    | { kind: 'effectStart'; effect: EffectId }
    | { kind: 'effectEnd'; effect: EffectId }
    | { kind: 'sickStart'; name: string }
    | { kind: 'sickEnd'; name: string }
    | { kind: 'seasonStart'; season: SeasonId }
    | { kind: 'researchDone'; research: ResearchId }
    | { kind: 'caravanArrive' }
    | { kind: 'caravanLeave' }
    | { kind: 'raidWarning'; strength: number }
    | { kind: 'raidWon'; silver: number; injured: string[] }
    | { kind: 'raidLost'; stolen: number; injured: string[] }
    | { kind: 'raidHid'; stolen: number }
    | { kind: 'raidPaid'; silver: number }
    | { kind: 'injuredEnd'; name: string }
    | { kind: 'recruited'; name: string }
    | { kind: 'goalDone'; goal: GoalId }
    | { kind: 'expeditionStart'; expedition: ExpeditionId; names: string[] }
    /** again = 開了「回來後再出發」（等大家能出門就會再去） */
    | { kind: 'expeditionReturn'; expedition: ExpeditionId; success: boolean; silver: number; relics: RelicId[]; injured: string[]; again: boolean }
    | { kind: 'relicBought'; relic: RelicId; silver: number }
    | { kind: 'goodsSold'; goods: number; silver: number }
);
export type LogKind = LogEntry['kind'];

export interface ColonyState {
    tick: number;
    /** PRNG 狀態 */
    rng: number;
    resources: Record<ResourceId, number>;
    /** 目標庫存：做到這個數量就停 */
    targets: Record<ResourceId, number>;
    buildings: Record<BuildingId, number>;
    queue: BuildJob[];
    colonists: Colonist[];
    effects: Effect[];
    research: {
        done: ResearchId[];
        /** 目前在研究的項目；null = 沒選（研究工作就沒事可做） */
        current: ResearchId | null;
        /** 各項目已累積的點數（切換研究不會歸零） */
        progress: Partial<Record<ResearchId, number>>;
        /** 排隊中的研究：目前的做完就接第一個（前置還沒好的跳過） */
        queue: ResearchId[];
    };
    /** 商隊停留到這個 tick（不含）；recruited = 這次已經招募過；relic = 帶來賣的遺物（賣掉或收齊了是 null）；null = 沒有商隊 */
    caravan: { until: number; recruited: boolean; relic: RelicId | null } | null;
    /** 已預警、還沒抵達的襲擊；choice 是玩家選的應對（預設迎戰，離線時照這個結算） */
    raid: { at: number; strength: number; choice: RaidChoice } | null;
    /** 上次襲擊預警的 tick（算冷卻）；null = 還沒來過 */
    lastRaid: number | null;
    /** 擊退過幾次襲擊（目標用） */
    raidsRepelled: number;
    /**
     * 遠征隊：returnAt = 回來的 tick；null = 在家等出發（開了 repeat：等大家都能出門、乾糧夠就再去同一個地方）。
     * guide = 雇嚮導（再出發時銀幣不夠就不雇）
     */
    expedition: { id: ExpeditionId; members: number[]; returnAt: number | null; repeat: boolean; guide: boolean } | null;
    /** 成功的遠征次數 */
    expeditionsWon: number;
    /** 各種遺物的數量（0–RELIC_MAX） */
    relics: Record<RelicId, number>;
    /** 已完成的目標（依完成順序） */
    goalsDone: GoalId[];
    /** 還沒用過的名字（流浪者加入時從這裡抽），開局時依當時語系決定 */
    namePool: string[];
    nextId: number;
    log: LogEntry[];
    logSeq: number;
    legacy: Legacy;
}

/** 跨局保留的傳承：第幾片荒地、還沒花的點數、買過的加成等級（「重新開始」也保留；存檔讀不了時沒得保留） */
export interface Legacy {
    generation: number;
    points: number;
    perks: Record<PerkId, number>;
}

const fill = <K extends string, V>(keys: readonly K[], value: (k: K) => V) =>
    Object.fromEntries(keys.map(k => [k, value(k)])) as Record<K, V>;

export const emptyLegacy = (): Legacy => ({ generation: 1, points: 0, perks: fill(PERKS, () => 0) });

/** 1–2 個不互斥的特質 */
function rollTraits(rand: () => number): TraitId[] {
    const first = TRAITS[Math.floor(rand() * TRAITS.length)];
    if (rand() >= SECOND_TRAIT_CHANCE) return [first];
    const options = TRAITS.filter(t => t !== first && !TRAIT_CONFLICTS.some(([a, b]) => (a === first && b === t) || (b === first && a === t)));
    return [first, options[Math.floor(rand() * options.length)]];
}

/** 從名字池抽一個（會從池子裡拿掉）；池子空了用編號 */
export function takeName(pool: string[], rand: () => number, id: number): string {
    return pool.length > 0 ? pool.splice(Math.floor(rand() * pool.length), 1)[0] : `#${id}`;
}

export function makeColonist(id: number, name: string, rand: () => number, food: number, rest: number): Colonist {
    return {
        id,
        name,
        traits: rollTraits(rand),
        skills: fill(SKILLS, () => ({ level: Math.floor(rand() * (START_SKILL_MAX + 1)), xp: 0 })),
        priorities: fill(WORKS, () => DEFAULT_PRIORITY),
        food,
        rest,
        thoughts: [],
        activity: { kind: 'idle' },
        sleep: null,
        breakUntil: null,
        sickUntil: null,
        injuredUntil: null,
        away: false,
    };
}

/**
 * names：依目前語系的名字池，開局抽 3 個不重複的（傳承的 settlers 會更多），剩下的留給之後加入的流浪者。
 * legacy：傳承加成（多的人、物資、技能、遺物在這裡給；產出與倉庫上限在用到的地方算）
 */
export function newColony(seed: number, names: readonly string[], legacy: Legacy = emptyLegacy()): ColonyState {
    let rng = seed | 0;
    const rand = () => {
        const [next, value] = nextRandom(rng);
        rng = next;
        return value;
    };

    const { perks } = legacy;
    const pool = [...names];
    const colonists: Colonist[] = [];
    const count = START_COLONISTS + perks.settlers;
    for (let i = 0; i < count; i++) {
        const id = i + 1;
        const c = makeColonist(id, takeName(pool, rand, id), rand, START_FOOD, START_REST);
        for (const k of SKILLS) c.skills[k].level = Math.min(MAX_SKILL, c.skills[k].level + perks.veterans);
        colonists.push(c);
    }
    const cap = BASE_CAP + perks.storage * PERK_STORAGE;
    const resources = { ...START_RESOURCES };
    for (const r of ['wood', 'stone', 'meal'] as const) resources[r] = Math.min(cap, resources[r] + perks.supplies * PERK_SUPPLIES);
    resources.rawFood = Math.min(cap, resources.rawFood + perks.settlers * PERK_SETTLER_FOOD);
    const relics = fill(RELICS, () => 0);
    for (let i = 0; i < perks.heirloom; i++) {
        const open = RELICS.filter(r => relics[r] < RELIC_MAX);
        relics[open[Math.floor(rand() * open.length)]] += 1;
    }

    const state: ColonyState = {
        tick: 0,
        rng,
        resources,
        targets: fill(RESOURCES, () => TARGET_UNLIMITED),
        buildings: fill(BUILDINGS, b => START_BUILDINGS[b] + (b === 'bed' ? perks.settlers : 0)),
        queue: [],
        colonists,
        effects: [],
        research: { done: [], current: null, progress: {}, queue: [] },
        caravan: null,
        raid: null,
        lastRaid: null,
        raidsRepelled: 0,
        expedition: null,
        expeditionsWon: 0,
        relics,
        goalsDone: [],
        namePool: pool,
        nextId: count + 1,
        log: [],
        logSeq: 0,
        legacy: structuredClone(legacy),
    };
    state.log.push({ seq: ++state.logSeq, tick: 0, kind: 'founded', names: colonists.map(c => c.name) });
    return state;
}

/** 倉庫上限（所有佔倉庫的資源共用同一個數字） */
export function capOf(state: ColonyState): number {
    return BASE_CAP + state.buildings.storehouse * STOREHOUSE_CAP + state.legacy.perks.storage * PERK_STORAGE;
}

/** 這項資源的上限；貨品與銀幣不佔倉庫，沒有上限 */
export function capFor(state: ColonyState, res: ResourceId): number {
    return UNCAPPED.includes(res) ? Infinity : capOf(state);
}

/** 這項資源做到多少就停：目標與上限取小的 */
export function limitOf(state: ColonyState, res: ResourceId): number {
    return Math.min(state.targets[res], capFor(state, res));
}

/** 一天中的分鐘數（0–1439） */
export function minuteOfDay(tick: number): number {
    return (START_MINUTE + tick * MINUTES_PER_TICK) % (24 * 60);
}

/** 第幾天（從 1 開始） */
export function dayOf(tick: number): number {
    return Math.floor((START_MINUTE + tick * MINUTES_PER_TICK) / (24 * 60)) + 1;
}

/** 這一天的季節（第 1 天是春天，每季 SEASON_DAYS 天） */
export function seasonOf(tick: number): SeasonId {
    return SEASONS[Math.floor((dayOf(tick) - 1) / SEASON_DAYS) % SEASONS.length];
}

/** 這一季的第幾天（從 1 開始） */
export function dayOfSeason(tick: number): number {
    return ((dayOf(tick) - 1) % SEASON_DAYS) + 1;
}
