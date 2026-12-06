// 殖民地狀態的型別與開局。整份狀態是純 JSON（存檔直接 JSON.stringify）。

import {
    BUILDINGS, DEFAULT_PRIORITY, RESOURCES, START_BUILDINGS, START_COLONISTS, START_FOOD,
    START_MINUTE, START_RESOURCES, START_REST, START_SKILL_MAX, BASE_CAP, STOREHOUSE_CAP,
    MINUTES_PER_TICK, TARGET_UNLIMITED, WORKS,
    type BuildingId, type Priority, type ResourceId, type ThoughtId, type WorkId,
} from './defs';
import { nextRandom } from './rng';

export interface Skill {
    level: number;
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
    | { kind: 'break' }
    | { kind: 'weak' };

export interface Colonist {
    id: number;
    name: string;
    skills: Record<WorkId, Skill>;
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

/** 日誌只存代碼與參數，文字由 UI 依語系翻譯（引擎不輸出文字） */
export type LogEntry = { seq: number; tick: number } & (
    | { kind: 'founded'; names: string[] }
    | { kind: 'built'; building: BuildingId }
    | { kind: 'buildBlocked'; building: BuildingId }
    | { kind: 'levelUp'; name: string; work: WorkId; level: number }
    | { kind: 'breakStart'; name: string }
    | { kind: 'breakEnd'; name: string }
    | { kind: 'weak'; name: string }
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
    nextId: number;
    log: LogEntry[];
    logSeq: number;
}

const fill = <K extends string, V>(keys: readonly K[], value: (k: K) => V) =>
    Object.fromEntries(keys.map(k => [k, value(k)])) as Record<K, V>;

/** names：依目前語系的名字池，開局從裡面抽 3 個不重複的 */
export function newColony(seed: number, names: readonly string[]): ColonyState {
    let rng = seed | 0;
    const rand = () => {
        const [next, value] = nextRandom(rng);
        rng = next;
        return value;
    };

    const pool = [...names];
    const colonists: Colonist[] = [];
    for (let i = 0; i < START_COLONISTS; i++) {
        const name = pool.length > 0 ? pool.splice(Math.floor(rand() * pool.length), 1)[0] : `#${i + 1}`;
        colonists.push({
            id: i + 1,
            name,
            skills: fill(WORKS, () => ({ level: Math.floor(rand() * (START_SKILL_MAX + 1)), xp: 0 })),
            priorities: fill(WORKS, () => DEFAULT_PRIORITY),
            food: START_FOOD,
            rest: START_REST,
            thoughts: [],
            activity: { kind: 'idle' },
            sleep: null,
            breakUntil: null,
        });
    }

    const state: ColonyState = {
        tick: 0,
        rng,
        resources: { ...START_RESOURCES },
        targets: fill(RESOURCES, () => TARGET_UNLIMITED),
        buildings: fill(BUILDINGS, b => START_BUILDINGS[b]),
        queue: [],
        colonists,
        nextId: START_COLONISTS + 1,
        log: [],
        logSeq: 0,
    };
    state.log.push({ seq: ++state.logSeq, tick: 0, kind: 'founded', names: colonists.map(c => c.name) });
    return state;
}

export function capOf(state: ColonyState): number {
    return BASE_CAP + state.buildings.storehouse * STOREHOUSE_CAP;
}

/** 這項資源做到多少就停：目標與上限取小的 */
export function limitOf(state: ColonyState, res: ResourceId): number {
    return Math.min(state.targets[res], capOf(state));
}

/** 一天中的分鐘數（0–1439） */
export function minuteOfDay(tick: number): number {
    return (START_MINUTE + tick * MINUTES_PER_TICK) % (24 * 60);
}

/** 第幾天（從 1 開始） */
export function dayOf(tick: number): number {
    return Math.floor((START_MINUTE + tick * MINUTES_PER_TICK) / (24 * 60)) + 1;
}
