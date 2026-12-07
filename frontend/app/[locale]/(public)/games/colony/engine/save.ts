// 存檔格式、版本遷移與讀檔驗證。只處理字串 ↔ 物件，讀寫 localStorage 在畫面層（colony-storage.ts）。
// 格式改了：SAVE_VERSION 加一、在 migrate 補一段舊版 → 新版，並加測試。

import { BUILDINGS, EFFECTS, EXPEDITION_TEAM_MAX, EXPEDITIONS, GOALS, PERK_DEFS, PERKS, RAID_CHOICES, RELIC_MAX, RELICS, RESEARCH, RESOURCES, SKILLS, TARGET_UNLIMITED, THOUGHTS, TRAITS, WORKS, PRIORITY_VALUES } from './defs';
import { emptyLegacy, type ColonyState } from './state';

/** 2：加 state.legacy（新一輪拓荒，2026-12-07）；3：加貨品 goods（工藝改做貨品給商隊收購，2026-12-07） */
export const SAVE_VERSION = 3;

export interface SaveFile {
    version: typeof SAVE_VERSION;
    /** 每次寫入 +1；多分頁時用來判斷誰的比較新 */
    rev: number;
    /** 模擬推進到的現實時間（ms） */
    lastTs: number;
    state: ColonyState;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const hasNums = (v: unknown, keys: readonly string[]) => isObj(v) && keys.every(k => isNum(v[k]));
const isNumOrNull = (v: unknown) => v === null || isNum(v);
const oneOf = (list: readonly string[], v: unknown) => typeof v === 'string' && list.includes(v);

function isColonist(v: unknown): boolean {
    if (!isObj(v)) return false;
    const { traits, skills, priorities, thoughts, activity, sleep } = v;
    return isNum(v.id) && typeof v.name === 'string' && isNum(v.food) && isNum(v.rest)
        && Array.isArray(traits) && traits.every(t => oneOf(TRAITS, t))
        && isObj(skills) && SKILLS.every(w => hasNums(skills[w], ['level', 'xp']))
        && isObj(priorities) && WORKS.every(w => (PRIORITY_VALUES as readonly unknown[]).includes(priorities[w]))
        && Array.isArray(thoughts) && thoughts.every(t => isObj(t) && typeof t.id === 'string' && t.id in THOUGHTS && isNum(t.until))
        && isObj(activity) && typeof activity.kind === 'string'
        && (sleep === null || (isObj(sleep) && typeof sleep.bed === 'boolean' && typeof sleep.collapsed === 'boolean'))
        && isNumOrNull(v.breakUntil) && isNumOrNull(v.sickUntil) && isNumOrNull(v.injuredUntil) && typeof v.away === 'boolean';
}

function isResearch(v: unknown): boolean {
    if (!isObj(v)) return false;
    const { done, current, progress, queue } = v;
    return Array.isArray(done) && done.every(d => oneOf(RESEARCH, d))
        && (current === null || oneOf(RESEARCH, current))
        && isObj(progress) && Object.entries(progress).every(([k, n]) => oneOf(RESEARCH, k) && isNum(n))
        && Array.isArray(queue) && queue.every(q => oneOf(RESEARCH, q));
}

function isExpedition(v: unknown): boolean {
    if (v === null) return true;
    return isObj(v) && oneOf(EXPEDITIONS, v.id) && isNumOrNull(v.returnAt) && typeof v.repeat === 'boolean' && typeof v.guide === 'boolean'
        && Array.isArray(v.members) && v.members.length >= 1 && v.members.length <= EXPEDITION_TEAM_MAX && v.members.every(isNum);
}

function isLegacy(v: unknown): boolean {
    if (!isObj(v) || !isNum(v.generation) || v.generation < 1 || !isNum(v.points) || v.points < 0) return false;
    const perks = v.perks;
    return isObj(perks) && PERKS.every(p => isNum(perks[p]) && Number.isInteger(perks[p]) && (perks[p] as number) >= 0 && (perks[p] as number) <= PERK_DEFS[p].max);
}

function isState(v: unknown): v is ColonyState {
    if (!isObj(v)) return false;
    return isNum(v.tick) && isNum(v.rng) && isNum(v.nextId) && isNum(v.logSeq)
        && hasNums(v.resources, RESOURCES) && hasNums(v.targets, RESOURCES) && hasNums(v.buildings, BUILDINGS)
        && Array.isArray(v.queue) && v.queue.every(j => isObj(j) && isNum(j.id) && (BUILDINGS as readonly unknown[]).includes(j.building) && isNum(j.progress) && typeof j.started === 'boolean')
        && Array.isArray(v.colonists) && v.colonists.length > 0 && v.colonists.every(isColonist)
        && Array.isArray(v.effects) && v.effects.every(e => isObj(e) && oneOf(EFFECTS, e.id) && isNum(e.until))
        && Array.isArray(v.namePool) && v.namePool.every(n => typeof n === 'string')
        && isResearch(v.research)
        && (v.caravan === null || (isObj(v.caravan) && isNum(v.caravan.until) && typeof v.caravan.recruited === 'boolean' && (v.caravan.relic === null || oneOf(RELICS, v.caravan.relic))))
        && (v.raid === null || (isObj(v.raid) && isNum(v.raid.at) && isNum(v.raid.strength) && oneOf(RAID_CHOICES, v.raid.choice)))
        && isNumOrNull(v.lastRaid) && isNum(v.raidsRepelled)
        && isExpedition(v.expedition) && isNum(v.expeditionsWon)
        && hasNums(v.relics, RELICS) && RELICS.every(r => (v.relics as Record<string, number>)[r] >= 0 && (v.relics as Record<string, number>)[r] <= RELIC_MAX)
        && Array.isArray(v.goalsDone) && v.goalsDone.every(g => oneOf(GOALS, g))
        && Array.isArray(v.log)
        && isLegacy(v.legacy);
}

/** 舊版存檔轉成目前版本；不認得的版本回傳 null */
function migrate(raw: Record<string, unknown>): Record<string, unknown> | null {
    switch (raw.version) {
        case 1:
            // 1 → 2：還沒有傳承，補預設（第 1 片荒地、沒有加成）
            return migrate({ ...raw, version: 2, state: isObj(raw.state) ? { ...raw.state, legacy: emptyLegacy() } : raw.state });
        case 2: {
            // 2 → 3：加貨品（0 件、目標不限）；銀幣不再由工藝產出，舊的銀幣目標留著也沒作用，一併改回不限
            const st = raw.state;
            const next = isObj(st) && isObj(st.resources) && isObj(st.targets)
                ? { ...st, resources: { ...st.resources, goods: 0 }, targets: { ...st.targets, goods: TARGET_UNLIMITED, silver: TARGET_UNLIMITED } }
                : st;
            return migrate({ ...raw, version: 3, state: next });
        }
        case 3:
            return raw;
        default:
            return null;
    }
}

/** 讀不了（JSON 壞掉、版本不認得、欄位不對）一律回 null，由呼叫端決定怎麼提示 */
export function parseSave(text: string): SaveFile | null {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isObj(raw)) return null;
    const save = migrate(raw);
    if (!save || !isNum(save.rev) || !isNum(save.lastTs) || !isState(save.state)) return null;
    return save as unknown as SaveFile;
}

export function serializeSave(save: SaveFile): string {
    return JSON.stringify(save);
}
