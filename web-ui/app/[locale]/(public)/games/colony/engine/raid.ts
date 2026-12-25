// 襲擊：每日事件抽到就先預警，RAID_WARNING_HOURS 小時後抵達，依玩家選的應對結算（預設迎戰）。
// 不變式照舊：殖民者不會死。代價只有資源被搶、受傷（不能工作一段時間）、心情變差。

import {
    INJURY_HOURS_MAX, INJURY_HOURS_MIN, MEDICINE_SICK, PALISADE_DEFENSE, RAID_BASE, RAID_COOLDOWN_DAYS, RAID_GRACE_DAYS,
    RAID_GROWTH, RAID_INJURY_LOST, RAID_RECORD_SPAN, RAID_INJURY_WON, RAID_LOOT, RAID_MAX, RAID_SPREAD, RAID_STEAL_HIDE, RAID_STEAL_LOST,
    RAID_TRIBUTE, RAID_WARNING_HOURS, RAID_XP_HOURS, RESOURCES, TICKS_PER_DAY, TICKS_PER_HOUR,
    skillMultiplier,
} from './defs';
import { addThought, combatMultiplier, gainXp, pushLog, rand } from './core';
import { dayOf, type Colonist, type ColonyState } from './state';

/** 能迎戰（或出遠征）的人：在殖民地、沒生病、沒受傷、沒餓昏、沒在罷工（睡著的會被叫醒） */
export function canFight(c: Colonist): boolean {
    return !c.away && c.sickUntil === null && c.injuredUntil === null && c.food > 0 && c.breakUntil === null;
}

/** 一群人的戰力：每人依戰鬥技能（0 級 0.5、10 級 1.5）× 武器 × 護甲（遠征隊也用這支） */
export function powerOf(s: ColonyState, people: readonly Colonist[]): number {
    return people.reduce((acc, c) => acc + skillMultiplier(c.skills.combat.level), 0) * combatMultiplier(s);
}

/** 目前的防禦力：迎戰的人的戰力 + 木柵；沒人能迎戰就是 0 */
export function defenseOf(s: ColonyState): number {
    const fighters = s.colonists.filter(canFight);
    if (fighters.length === 0) return 0;
    return powerOf(s, fighters) + s.buildings.palisade * PALISADE_DEFENSE;
}

/** 迎戰的勝率：防禦² ／（防禦² + 強度²），旗鼓相當是一半 */
export function winChance(defense: number, strength: number): number {
    if (defense <= 0) return 0;
    return (defense * defense) / (defense * defense + strength * strength);
}

/** 付錢打發要幾個銀幣 */
export const tributeOf = (strength: number) => Math.ceil(strength * RAID_TRIBUTE);

/** 每日事件抽籤的條件：過了保護期、沒有正在逼近的襲擊、離上次夠久 */
export function raidEligible(s: ColonyState): boolean {
    return dayOf(s.tick) > RAID_GRACE_DAYS
        && s.raid === null
        && (s.lastRaid === null || s.tick - s.lastRaid >= RAID_COOLDOWN_DAYS * TICKS_PER_DAY);
}

/** 今天的襲擊基準強度（實際會再 ±RAID_SPREAD 浮動）：隨天數成長，最高 RAID_MAX */
export function baseRaidStrength(s: ColonyState): number {
    const days = Math.max(0, dayOf(s.tick) - RAID_GRACE_DAYS - 1);
    return Math.min(RAID_MAX, RAID_BASE + RAID_GROWTH * days);
}

/** 最近 RAID_RECORD_SPAN 次迎戰（擊退或沒擋下；躲起來、付錢不算）輸了幾次；從日誌找，太久以前被擠掉的看不到 */
export function raidRecord(s: ColonyState): { fights: number; lost: number } {
    const fights = s.log.filter(e => e.kind === 'raidWon' || e.kind === 'raidLost').slice(-RAID_RECORD_SPAN);
    return { fights: fights.length, lost: fights.filter(e => e.kind === 'raidLost').length };
}

/** 預警：強度隨天數成長（四捨五入到 0.1） */
export function startRaid(s: ColonyState): void {
    const spread = 1 + RAID_SPREAD * (rand(s) * 2 - 1);
    const strength = Math.round(Math.min(RAID_MAX, baseRaidStrength(s) * spread) * 10) / 10;
    s.raid = { at: s.tick + RAID_WARNING_HOURS * TICKS_PER_HOUR, strength, choice: 'fight' };
    s.lastRaid = s.tick;
    pushLog(s, { kind: 'raidWarning', strength });
}

/** 每種資源（含銀幣）都被搶走一定比例，回傳百分比給日誌 */
function steal(s: ColonyState, fraction: number): number {
    for (const r of RESOURCES) s.resources[r] *= 1 - fraction;
    return Math.round(fraction * 100);
}

/** 受傷 INJURY_HOURS 小時（醫術減半）；已經受傷的取比較晚的 */
export function injure(s: ColonyState, c: Colonist): void {
    const hours = INJURY_HOURS_MIN + Math.floor(rand(s) * (INJURY_HOURS_MAX - INJURY_HOURS_MIN + 1));
    const factor = s.research.done.includes('medicine') ? MEDICINE_SICK : 1;
    const until = s.tick + Math.round(hours * factor) * TICKS_PER_HOUR;
    c.injuredUntil = Math.max(c.injuredUntil ?? 0, until);
}

/** 每 tick 呼叫：襲擊抵達就結算 */
export function resolveRaid(s: ColonyState): void {
    const raid = s.raid;
    if (!raid || s.tick < raid.at) return;
    s.raid = null;
    const { strength, choice } = raid;

    if (choice === 'pay') {
        const cost = tributeOf(strength);
        // 銀幣不夠（例如中間被商隊花掉）就改成迎戰
        if (s.resources.silver >= cost) {
            s.resources.silver -= cost;
            pushLog(s, { kind: 'raidPaid', silver: cost });
            return;
        }
    }
    if (choice === 'hide') {
        const stolen = steal(s, RAID_STEAL_HIDE);
        for (const c of s.colonists) addThought(c, 'raided', s.tick);
        pushLog(s, { kind: 'raidHid', stolen });
        return;
    }

    const fighters = s.colonists.filter(canFight);
    const defense = defenseOf(s);
    const won = rand(s) < winChance(defense, strength);
    for (const c of fighters) gainXp(s, c, 'combat', RAID_XP_HOURS * TICKS_PER_HOUR);
    const injuryChance = won ? Math.min(RAID_INJURY_LOST, (RAID_INJURY_WON * strength) / defense) : RAID_INJURY_LOST;
    const injured = fighters.filter(() => rand(s) < injuryChance);
    for (const c of injured) injure(s, c);
    const names = injured.map(c => c.name);

    if (won) {
        const silver = Math.round(strength * RAID_LOOT);
        s.resources.silver += silver;
        s.raidsRepelled += 1;
        for (const c of s.colonists) addThought(c, 'victory', s.tick);
        pushLog(s, { kind: 'raidWon', silver, injured: names });
    } else {
        const stolen = steal(s, RAID_STEAL_LOST);
        for (const c of s.colonists) addThought(c, 'raided', s.tick);
        pushLog(s, { kind: 'raidLost', stolen, injured: names });
    }
}
