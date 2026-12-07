// 遠征：研究偵察後可以派 1–3 人出門，幾天後回來結算：成功帶回銀幣與遺物，失敗空手、多半受傷。
// 出門的人 away = true：step 直接跳過（需求凍結），也不算進襲擊的防禦力。不變式照舊：殖民者不會死。
// 開了「回來後再出發」：隊伍回來後留在家裡等，等隊員都能出門（傷養好）、乾糧夠就再去同一個地方，離線時也照跑。

import {
    EXPEDITION_DEFS, EXPEDITION_GUIDE_POWER, EXPEDITION_INJURY_LOST, EXPEDITION_INJURY_WON, EXPEDITION_MEALS_PER_DAY,
    EXPEDITION_TEAM_MAX, EXPEDITION_XP_HOURS_PER_DAY, RELIC_DUPLICATE_SILVER, TICKS_PER_DAY, TICKS_PER_HOUR,
    type ExpeditionId, type RelicId,
} from './defs';
import { gainXp, pushLog, rand, randomOpenRelic } from './core';
import { canFight, injure, powerOf, winChance } from './raid';
import type { Colonist, ColonyState } from './state';

/** 這隊人出發要帶幾份料理 */
export const mealsFor = (id: ExpeditionId, people: number) => EXPEDITION_DEFS[id].days * EXPEDITION_MEALS_PER_DAY * people;

/** 成功率（同襲擊的公式：隊伍戰力（＋嚮導）對上地點的危險度） */
export function expeditionChance(s: ColonyState, id: ExpeditionId, members: readonly Colonist[], guide: boolean): number {
    if (members.length === 0) return 0;
    return winChance(powerOf(s, members) + (guide ? EXPEDITION_GUIDE_POWER : 0), EXPEDITION_DEFS[id].danger);
}

/** 1–3 個不重複、現在能出門的人；不行就回 null */
function team(s: ColonyState, memberIds: readonly number[]): Colonist[] | null {
    if (memberIds.length < 1 || memberIds.length > EXPEDITION_TEAM_MAX || new Set(memberIds).size !== memberIds.length) return null;
    const members = memberIds.map(id => s.colonists.find(c => c.id === id));
    return members.every((c): c is Colonist => c !== undefined && canFight(c)) ? members : null;
}

/** 現在能不能出發：研究過偵察、沒有隊伍（在外面或在等）、隊員都能出門、料理夠、要雇嚮導的話銀幣夠 */
export function canStartExpedition(s: ColonyState, id: ExpeditionId, memberIds: readonly number[], guide: boolean): boolean {
    return s.research.done.includes('scouting')
        && s.expedition === null
        && team(s, memberIds) !== null
        && s.resources.meal >= mealsFor(id, memberIds.length)
        && (!guide || s.resources.silver >= EXPEDITION_DEFS[id].guide);
}

/** 出發（呼叫前先確認隊員都能出門、料理夠）：扣乾糧與嚮導費，睡著的叫醒 */
export function departExpedition(s: ColonyState, id: ExpeditionId, memberIds: readonly number[], repeat: boolean, guide: boolean): void {
    const members = team(s, memberIds)!;
    s.resources.meal -= mealsFor(id, members.length);
    if (guide) s.resources.silver -= EXPEDITION_DEFS[id].guide;
    for (const c of members) {
        c.away = true;
        c.sleep = null;
        c.activity = { kind: 'away' };
    }
    s.expedition = { id, members: members.map(c => c.id), returnAt: s.tick + EXPEDITION_DEFS[id].days * TICKS_PER_DAY, repeat, guide };
    pushLog(s, { kind: 'expeditionStart', expedition: id, names: members.map(c => c.name) });
}

/** 在家等再出發的隊伍：大家都能出門、料理夠就走（嚮導費不夠就不雇） */
function tryRepeat(s: ColonyState): void {
    const exp = s.expedition!;
    if (team(s, exp.members) === null || s.resources.meal < mealsFor(exp.id, exp.members.length)) return;
    departExpedition(s, exp.id, exp.members, true, exp.guide && s.resources.silver >= EXPEDITION_DEFS[exp.id].guide);
}

/** 每 tick 呼叫：等出發的隊伍看能不能走；在外面的隊伍到時間就回來結算 */
export function resolveExpedition(s: ColonyState): void {
    const exp = s.expedition;
    if (!exp) return;
    if (exp.returnAt === null) {
        tryRepeat(s);
        return;
    }
    if (s.tick < exp.returnAt) return;

    const def = EXPEDITION_DEFS[exp.id];
    const members = s.colonists.filter(c => exp.members.includes(c.id));
    for (const c of members) {
        c.away = false;
        c.activity = { kind: 'idle' };
    }

    const success = rand(s) < expeditionChance(s, exp.id, members, exp.guide);
    for (const c of members) gainXp(s, c, 'combat', def.days * EXPEDITION_XP_HOURS_PER_DAY * TICKS_PER_HOUR);
    const injured = members.filter(() => rand(s) < (success ? EXPEDITION_INJURY_WON : EXPEDITION_INJURY_LOST));
    for (const c of injured) injure(s, c);

    let silver = 0;
    const relics: RelicId[] = [];
    if (success) {
        silver = def.silver[0] + Math.floor(rand(s) * (def.silver[1] - def.silver[0] + 1));
        const count = Math.floor(def.relics) + (rand(s) < def.relics % 1 ? 1 : 0);
        for (let i = 0; i < count; i++) {
            const relic = randomOpenRelic(s);
            if (relic) {
                s.relics[relic] += 1;
                relics.push(relic);
            } else {
                silver += RELIC_DUPLICATE_SILVER;
            }
        }
        s.resources.silver += silver;
        s.expeditionsWon += 1;
    }

    pushLog(s, { kind: 'expeditionReturn', expedition: exp.id, success, silver, relics, injured: injured.map(c => c.name), again: exp.repeat });
    s.expedition = exp.repeat ? { ...exp, returnAt: null } : null;
    if (exp.repeat) tryRepeat(s);
}
