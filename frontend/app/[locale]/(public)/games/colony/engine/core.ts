// step / events / raid 共用的小工具：日誌、亂數、想法、心情、經驗值。

import {
    BELL_TOWER_MOOD, COLD_MOOD, HARVEST_MOOD, HUNGRY_BELOW, HUNGRY_MOOD, INJURED_MOOD, LOG_LIMIT, MAX_SKILL, MOOD_BASE, SICK_MOOD, STARVING_MOOD,
    MAX_COLONISTS, RELIC_DEFENSE, RELIC_MAX, RELIC_MOOD, RELIC_WORK, RELIC_WORK_BONUS, RELICS, THOUGHTS, TICKS_PER_HOUR, TRAIT_DEFS,
    WANDERER_FOOD, WANDERER_REST, WEAPONS_DEFENSE, xpToNext,
    type RelicId, type SkillId, type ThoughtId, type TraitId, type WorkId,
} from './defs';
import { nextRandom } from './rng';
import { makeColonist, takeName, type Colonist, type ColonyState, type Effect, type LogEntry } from './state';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type LogInput = DistributiveOmit<LogEntry, 'seq' | 'tick'>;

export function pushLog(s: ColonyState, entry: LogInput): void {
    s.log.push({ ...entry, seq: ++s.logSeq, tick: s.tick } as LogEntry);
    if (s.log.length > LOG_LIMIT) s.log.splice(0, s.log.length - LOG_LIMIT);
}

export function rand(s: ColonyState): number {
    const [next, value] = nextRandom(s.rng);
    s.rng = next;
    return value;
}

export function addThought(c: Colonist, id: ThoughtId, tick: number): void {
    const until = tick + THOUGHTS[id].hours * TICKS_PER_HOUR;
    const existing = c.thoughts.find(t => t.id === id);
    if (existing) existing.until = until;
    else c.thoughts.push({ id, until });
}

export type MoodReasonId = ThoughtId | TraitId | 'hungry' | 'starving' | 'sick' | 'injured' | 'cold' | 'harvest' | 'bellTower' | 'musicBox';

/** 所有人共用的心情加成來源：鐘樓層數、音樂盒（遺物）數量 */
export interface MoodColony {
    bellTower?: number;
    musicBox?: number;
}
export const moodColony = (s: ColonyState): MoodColony => ({ bellTower: s.buildings.bellTower, musicBox: s.relics.musicBox });

/** 心情的組成（UI 顯示想法明細也用這支） */
export function moodReasons(c: Colonist, effects: readonly Effect[], colony: MoodColony = {}): { id: MoodReasonId; mood: number }[] {
    const { bellTower = 0, musicBox = 0 } = colony;
    const out: { id: MoodReasonId; mood: number }[] = [];
    for (const t of c.traits) {
        const mood = TRAIT_DEFS[t].mood;
        if (mood) out.push({ id: t, mood });
    }
    for (const t of c.thoughts) out.push({ id: t.id, mood: THOUGHTS[t.id].mood });
    if (c.food < HUNGRY_BELOW) out.push({ id: 'hungry', mood: HUNGRY_MOOD });
    if (c.food <= 0) out.push({ id: 'starving', mood: STARVING_MOOD });
    if (c.sickUntil !== null) out.push({ id: 'sick', mood: SICK_MOOD });
    if (c.injuredUntil !== null) out.push({ id: 'injured', mood: INJURED_MOOD });
    if (effects.some(e => e.id === 'coldSnap')) out.push({ id: 'cold', mood: COLD_MOOD });
    if (effects.some(e => e.id === 'harvest')) out.push({ id: 'harvest', mood: HARVEST_MOOD });
    if (bellTower > 0) out.push({ id: 'bellTower', mood: bellTower * BELL_TOWER_MOOD });
    if (musicBox > 0) out.push({ id: 'musicBox', mood: musicBox * RELIC_MOOD });
    return out;
}

export function moodOf(c: Colonist, effects: readonly Effect[], colony: MoodColony = {}): number {
    const sum = moodReasons(c, effects, colony).reduce((acc, r) => acc + r.mood, MOOD_BASE);
    return Math.max(0, Math.min(100, sum));
}

/** 特質倍率相乘（沒有的欄位當 1） */
export function traitFactor(c: Colonist, key: 'output' | 'hunger' | 'xp'): number {
    return c.traits.reduce((acc, t) => acc * (TRAIT_DEFS[t][key] ?? 1), 1);
}

/** 遺物對這項工作的產出倍率（種子在 farmCapacity 另外算） */
export function relicWork(s: ColonyState, work: WorkId): number {
    return RELICS.reduce((acc, r) => (RELIC_WORK[r] === work ? acc + RELIC_WORK_BONUS * s.relics[r] : acc), 1);
}

/** 隨機一個還沒滿的遺物（不會改數量）；全部收齊回傳 null */
export function randomOpenRelic(s: ColonyState): RelicId | null {
    const open = RELICS.filter(r => s.relics[r] < RELIC_MAX);
    return open.length === 0 ? null : open[Math.floor(rand(s) * open.length)];
}

/** 殖民者戰力倍率（襲擊與遠征共用）：武器研究 × 舊式護甲 */
export function combatMultiplier(s: ColonyState): number {
    return (s.research.done.includes('weapons') ? WEAPONS_DEFENSE : 1) * (1 + RELIC_DEFENSE * s.relics.armor);
}

const EPS = 1e-9;

/** 加經驗值（單位是「工作的 tick 數」，好學 ×1.5），夠了就升級並寫日誌 */
export function gainXp(s: ColonyState, c: Colonist, skillId: SkillId, ticks = 1): void {
    const skill = c.skills[skillId];
    skill.xp += ticks * traitFactor(c, 'xp');
    while (skill.level < MAX_SKILL && skill.xp >= xpToNext(skill.level) * TICKS_PER_HOUR - EPS) {
        skill.xp = Math.max(0, skill.xp - xpToNext(skill.level) * TICKS_PER_HOUR);
        skill.level += 1;
        pushLog(s, { kind: 'levelUp', name: c.name, skill: skillId, level: skill.level });
    }
    if (skill.level >= MAX_SKILL) skill.xp = 0;
}

/** 新夥伴加入（流浪者、招募、目標獎勵共用）：其他人得到「新夥伴」想法。人數滿了回傳 null */
export function joinColony(s: ColonyState, kind: 'wanderer' | 'recruited'): Colonist | null {
    if (s.colonists.length >= MAX_COLONISTS) return null;
    const r = () => rand(s);
    const id = s.nextId++;
    const c = makeColonist(id, takeName(s.namePool, r, id), r, WANDERER_FOOD, WANDERER_REST);
    for (const other of s.colonists) addThought(other, 'newcomer', s.tick);
    s.colonists.push(c);
    pushLog(s, { kind, name: c.name });
    return c;
}
