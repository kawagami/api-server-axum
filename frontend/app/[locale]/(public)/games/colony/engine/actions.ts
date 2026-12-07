// 玩家操作。一律回傳新的 state（不改傳入的），畫面層可以把 state 當不可變資料用。

import {
    BUILDING_DEFS, CANCEL_REFUND, MAX_COLONISTS, RECRUIT_PRICE, RELIC_MAX, RELIC_PRICE, RESEARCH_DEFS, TARGET_UNLIMITED, TRADE_BUNDLE, TRADE_PRICE,
    type BuildingId, type ExpeditionId, type Priority, type RaidChoice, type ResearchId, type ResourceId, type TradeGood, type WorkId,
} from './defs';
import { joinColony, pushLog } from './core';
import { canStartExpedition, departExpedition } from './expedition';
import { tributeOf } from './raid';
import { capFor, type ColonyState } from './state';

export function setPriority(state: ColonyState, colonistId: number, work: WorkId, priority: Priority): ColonyState {
    const s = structuredClone(state);
    const c = s.colonists.find(x => x.id === colonistId);
    if (c) c.priorities[work] = priority;
    return s;
}

export function setTarget(state: ColonyState, res: ResourceId, value: number): ColonyState {
    const s = structuredClone(state);
    s.targets[res] = Number.isFinite(value) ? Math.max(0, Math.min(TARGET_UNLIMITED, Math.floor(value))) : 0;
    return s;
}

/** 還能不能再排一座（研究過前置、max 要算上佇列裡還沒蓋好的） */
export function canEnqueue(state: ColonyState, building: BuildingId): boolean {
    const { max, requires } = BUILDING_DEFS[building];
    if (requires !== undefined && !state.research.done.includes(requires)) return false;
    if (max === undefined) return true;
    const queued = state.queue.filter(j => j.building === building).length;
    return state.buildings[building] + queued < max;
}

export function enqueueBuilding(state: ColonyState, building: BuildingId): ColonyState {
    if (!canEnqueue(state, building)) return state;
    const s = structuredClone(state);
    s.queue.push({ id: s.nextId++, building, progress: 0, started: false, blockedLogged: false });
    return s;
}

/** 取消佇列裡的建築；已開工的退回一半材料（無條件捨去） */
export function cancelJob(state: ColonyState, jobId: number): ColonyState {
    const index = state.queue.findIndex(j => j.id === jobId);
    if (index < 0) return state;
    const s = structuredClone(state);
    const [job] = s.queue.splice(index, 1);
    if (job.started) {
        for (const [res, n] of Object.entries(BUILDING_DEFS[job.building].cost)) {
            s.resources[res as ResourceId] += Math.floor((n ?? 0) * CANCEL_REFUND);
        }
    }
    return s;
}

/** 這個研究現在能不能選：還沒完成、前置研究已完成 */
export function canResearch(state: ColonyState, id: ResearchId): boolean {
    const requires = RESEARCH_DEFS[id].requires;
    return !state.research.done.includes(id) && (requires === undefined || state.research.done.includes(requires));
}

/** 選擇目前要研究的項目（null = 不研究） */
export function setResearch(state: ColonyState, id: ResearchId | null): ColonyState {
    if (id !== null && !canResearch(state, id)) return state;
    const s = structuredClone(state);
    s.research.current = id;
    if (id !== null) s.research.queue = s.research.queue.filter(q => q !== id);
    return s;
}

/** 加入／移出研究排隊（沒有在研究、又能研究的話直接開始）；排隊不檢查前置，輪到時前置還沒好就先跳過 */
export function toggleResearchQueue(state: ColonyState, id: ResearchId): ColonyState {
    if (state.research.done.includes(id) || state.research.current === id) return state;
    if (state.research.queue.includes(id)) {
        const s = structuredClone(state);
        s.research.queue = s.research.queue.filter(q => q !== id);
        return s;
    }
    if (state.research.current === null && canResearch(state, id)) return setResearch(state, id);
    const s = structuredClone(state);
    s.research.queue.push(id);
    return s;
}

export type TradeSide = 'buy' | 'sell';

/** 商隊在、而且付得起／放得下才能交易（一次一份 = TRADE_BUNDLE 個） */
export function canTrade(state: ColonyState, good: TradeGood, side: TradeSide): boolean {
    if (!state.caravan) return false;
    const r = state.resources;
    if (side === 'sell') return r[good] >= TRADE_BUNDLE;
    return r.silver >= TRADE_PRICE[good].buy && capFor(state, good) - r[good] >= TRADE_BUNDLE;
}

export function trade(state: ColonyState, good: TradeGood, side: TradeSide): ColonyState {
    if (!canTrade(state, good, side)) return state;
    const s = structuredClone(state);
    const price = TRADE_PRICE[good];
    if (side === 'sell') {
        s.resources[good] -= TRADE_BUNDLE;
        s.resources.silver += price.sell;
    } else {
        s.resources.silver -= price.buy;
        s.resources[good] += TRADE_BUNDLE;
    }
    return s;
}

/** 付得起打發的銀幣才能選「付錢」 */
export function canPayRaid(state: ColonyState): boolean {
    return state.raid !== null && state.resources.silver >= tributeOf(state.raid.strength);
}

/** 選擇襲擊的應對（預警期間才有效） */
export function setRaidChoice(state: ColonyState, choice: RaidChoice): ColonyState {
    if (!state.raid || state.raid.choice === choice) return state;
    if (choice === 'pay' && !canPayRaid(state)) return state;
    const s = structuredClone(state);
    s.raid!.choice = choice;
    return s;
}

/** 商隊在、這次還沒招募過、付得起、人數沒滿才能招募 */
export function canRecruit(state: ColonyState): boolean {
    return state.caravan !== null && !state.caravan.recruited
        && state.resources.silver >= RECRUIT_PRICE && state.colonists.length < MAX_COLONISTS;
}

export function recruit(state: ColonyState): ColonyState {
    if (!canRecruit(state)) return state;
    const s = structuredClone(state);
    s.resources.silver -= RECRUIT_PRICE;
    s.caravan!.recruited = true;
    joinColony(s, 'recruited');
    return s;
}

/** 派遠征隊出門（不能出發就原樣回傳） */
export function startExpedition(state: ColonyState, id: ExpeditionId, memberIds: readonly number[], repeat: boolean, guide: boolean): ColonyState {
    if (!canStartExpedition(state, id, memberIds, guide)) return state;
    const s = structuredClone(state);
    departExpedition(s, id, memberIds, repeat, guide);
    return s;
}

/** 切換「回來後再出發」；在家等出發的隊伍關掉就直接解散 */
export function setExpeditionRepeat(state: ColonyState, repeat: boolean): ColonyState {
    if (!state.expedition || state.expedition.repeat === repeat) return state;
    const s = structuredClone(state);
    if (!repeat && s.expedition!.returnAt === null) s.expedition = null;
    else s.expedition!.repeat = repeat;
    return s;
}

/** 商隊有帶遺物、還沒收滿那種、付得起才能買 */
export function canBuyRelic(state: ColonyState): boolean {
    const relic = state.caravan?.relic;
    return relic != null && state.relics[relic] < RELIC_MAX && state.resources.silver >= RELIC_PRICE;
}

export function buyRelic(state: ColonyState): ColonyState {
    if (!canBuyRelic(state)) return state;
    const s = structuredClone(state);
    const relic = s.caravan!.relic!;
    s.resources.silver -= RELIC_PRICE;
    s.relics[relic] += 1;
    s.caravan!.relic = null;
    pushLog(s, { kind: 'relicBought', relic, silver: RELIC_PRICE });
    return s;
}
