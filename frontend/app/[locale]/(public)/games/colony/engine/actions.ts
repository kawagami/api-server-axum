// 玩家操作。一律回傳新的 state（不改傳入的），畫面層可以把 state 當不可變資料用。

import { BUILDING_DEFS, CANCEL_REFUND, TARGET_UNLIMITED, type BuildingId, type Priority, type ResourceId, type WorkId } from './defs';
import type { ColonyState } from './state';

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

/** 還能不能再排一座（max 要算上佇列裡還沒蓋好的） */
export function canEnqueue(state: ColonyState, building: BuildingId): boolean {
    const max = BUILDING_DEFS[building].max;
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
