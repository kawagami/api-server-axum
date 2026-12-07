// 依現實時間推進：線上每秒呼叫一次、開頁時補算離線，都是同一支（底下就是連續呼叫 step）。

import { BUILDINGS, CARAVAN_HOURS, OFFLINE_CAP_TICKS, RESOURCES, TICK_MS, TICKS_PER_HOUR, type BuildingId, type ResourceId } from './defs';
import type { ColonyState, LogEntry } from './state';
import { step } from './step';

export function advance(state: ColonyState, ticks: number): ColonyState {
    if (ticks <= 0) return state;
    const s = structuredClone(state);
    for (let i = 0; i < ticks; i++) step(s);
    return s;
}

export interface CatchUpResult {
    state: ColonyState;
    /** 新的時間基準：跑掉的 tick 對應的時間往前推，餘數留到下次 */
    lastTs: number;
    ran: number;
    /** 超過離線上限、多的部分丟掉了 */
    capped: boolean;
}

export function catchUp(state: ColonyState, lastTs: number, now: number): CatchUpResult {
    const elapsed = now - lastTs;
    // 系統時間倒退：當作經過 0，不倒扣
    if (elapsed < 0) return { state, lastTs: now, ran: 0, capped: false };
    const due = Math.floor(elapsed / TICK_MS);
    if (due === 0) return { state, lastTs, ran: 0, capped: false };
    const capped = due > OFFLINE_CAP_TICKS;
    const ran = capped ? OFFLINE_CAP_TICKS : due;
    return {
        state: advance(state, ran),
        lastTs: capped ? now - (elapsed % TICK_MS) : lastTs + ran * TICK_MS,
        ran,
        capped,
    };
}

/** 「你不在的時候」要列出的日誌種類（蓋好的建築另外統計、技能升級只算次數，否則會洗掉真正的大事） */
const SUMMARY_KINDS = new Set<LogEntry['kind']>([
    'breakStart', 'weak', 'wanderer', 'effectStart', 'sickStart', 'seasonStart', 'researchDone', 'caravanArrive',
    'raidWarning', 'raidWon', 'raidLost', 'raidHid', 'raidPaid', 'recruited', 'goalDone', 'expeditionReturn',
]);
/** 背景分頁的 timer 會被節流到每分鐘一次，容許這麼多 tick 的落差才判定為「被上限截掉」 */
const CAP_TOLERANCE_TICKS = 24;

export interface AwaySummary {
    realMs: number;
    ticks: number;
    capped: boolean;
    resources: Record<ResourceId, number>;
    built: Partial<Record<BuildingId, number>>;
    events: LogEntry[];
    /** 技能升級次數 */
    levelUps: number;
    /** 日誌最多留 200 筆，離開太久時前面的事件已經被擠掉 */
    eventsTruncated: boolean;
}

export function summarize(before: ColonyState, after: ColonyState, realMs: number): AwaySummary {
    const ticks = after.tick - before.tick;
    const built: Partial<Record<BuildingId, number>> = {};
    for (const b of BUILDINGS) {
        const diff = after.buildings[b] - before.buildings[b];
        if (diff > 0) built[b] = diff;
    }
    const newEntries = after.log.filter(e => e.seq > before.logSeq);
    const caravanArrivedAt = after.caravan ? after.caravan.until - CARAVAN_HOURS * TICKS_PER_HOUR : null;
    return {
        realMs,
        ticks,
        capped: Math.floor(realMs / TICK_MS) - ticks > CAP_TOLERANCE_TICKS,
        resources: Object.fromEntries(RESOURCES.map(r => [r, after.resources[r] - before.resources[r]])) as Record<ResourceId, number>,
        built,
        // 商隊只停一天：只列現在還在的那一次，來了又走的不列，免得以為還能交易
        events: newEntries.filter(e => SUMMARY_KINDS.has(e.kind) && (e.kind !== 'caravanArrive' || e.tick === caravanArrivedAt)),
        levelUps: newEntries.filter(e => e.kind === 'levelUp').length,
        eventsTruncated: newEntries.length < after.logSeq - before.logSeq,
    };
}
