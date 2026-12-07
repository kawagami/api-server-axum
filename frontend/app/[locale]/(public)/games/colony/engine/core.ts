// step / events / raid 共用的小工具：日誌、亂數、想法、心情、經驗值。

import {
    BELL_TOWER_MOOD, COLD_MOOD, HARVEST_MOOD, HUNGRY_BELOW, HUNGRY_MOOD, INJURED_MOOD, LOG_LIMIT, MAX_SKILL, MOOD_BASE, SICK_MOOD, STARVING_MOOD,
    MAX_COLONISTS, THOUGHTS, TICKS_PER_HOUR, TRAIT_DEFS, WANDERER_FOOD, WANDERER_REST, xpToNext,
    type SkillId, type ThoughtId, type TraitId,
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

export type MoodReasonId = ThoughtId | TraitId | 'hungry' | 'starving' | 'sick' | 'injured' | 'cold' | 'harvest' | 'bellTower';

/** 心情的組成（UI 顯示想法明細也用這支）；bellTower = 鐘樓層數 */
export function moodReasons(c: Colonist, effects: readonly Effect[], bellTower = 0): { id: MoodReasonId; mood: number }[] {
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
    return out;
}

export function moodOf(c: Colonist, effects: readonly Effect[], bellTower = 0): number {
    const sum = moodReasons(c, effects, bellTower).reduce((acc, r) => acc + r.mood, MOOD_BASE);
    return Math.max(0, Math.min(100, sum));
}

/** 特質倍率相乘（沒有的欄位當 1） */
export function traitFactor(c: Colonist, key: 'output' | 'hunger' | 'xp'): number {
    return c.traits.reduce((acc, t) => acc * (TRAIT_DEFS[t][key] ?? 1), 1);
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
