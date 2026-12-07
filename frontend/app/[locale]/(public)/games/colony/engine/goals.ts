// 目標：給新玩家方向，也給後期一個終點（鐘樓落成）。每 tick 檢查所有還沒完成的目標，
// 先達成的先給獎勵並寫日誌（例如還在等冬天過去時，招募到第 6 人照樣算完成）。畫面依 GOALS 順序顯示還沒完成的。

import {
    GOAL_BEDS, GOAL_COLONISTS, GOAL_REWARD, GOAL_WINTER_DAY, GOALS, RESEARCH, UNCAPPED, WANDERER_FALLBACK_SILVER,
    BUILDING_DEFS, type GoalId, type ResourceId,
} from './defs';
import { joinColony, pushLog } from './core';
import { capFor, dayOf, type ColonyState } from './state';

/** 還沒完成的目標（依 GOALS 順序）；第一個就是畫面上的「目前目標」 */
export function pendingGoals(s: ColonyState): GoalId[] {
    return GOALS.filter(g => !s.goalsDone.includes(g));
}

/** 目標進度（畫面顯示「n／目標」） */
export function goalProgress(s: ColonyState, id: GoalId): { n: number; of: number } {
    const b = s.buildings;
    switch (id) {
        case 'campfire':
        case 'storehouse':
        case 'workbench':
            return { n: Math.min(1, b[id]), of: 1 };
        case 'beds':
            return { n: Math.min(GOAL_BEDS, b.bed), of: GOAL_BEDS };
        case 'research':
            return { n: Math.min(1, s.research.done.length), of: 1 };
        case 'winter':
            return { n: Math.min(GOAL_WINTER_DAY, dayOf(s.tick)), of: GOAL_WINTER_DAY };
        case 'raid':
            return { n: Math.min(1, s.raidsRepelled), of: 1 };
        case 'colonists':
            return { n: Math.min(GOAL_COLONISTS, s.colonists.length), of: GOAL_COLONISTS };
        case 'expedition':
            return { n: Math.min(1, s.expeditionsWon), of: 1 };
        case 'allResearch':
            return { n: s.research.done.length, of: RESEARCH.length };
        case 'bellTower':
            return { n: b.bellTower, of: BUILDING_DEFS.bellTower.max! };
    }
}

function giveReward(s: ColonyState, id: GoalId): void {
    const reward = GOAL_REWARD[id];
    if (reward.kind === 'colonist') {
        if (!joinColony(s, 'wanderer')) s.resources.silver += WANDERER_FALLBACK_SILVER;
    } else if (reward.kind === 'resources') {
        for (const [res, n] of Object.entries(reward.resources) as [ResourceId, number][]) {
            const r = s.resources;
            r[res] = UNCAPPED.includes(res) ? r[res] + n : Math.max(r[res], Math.min(capFor(s, res), r[res] + n));
        }
    }
}

/** 每 tick 呼叫：達成的目標給獎勵（獎勵的新夥伴可能讓「6 人」接著達成，所以重跑到沒有新的為止） */
export function checkGoals(s: ColonyState): void {
    for (let changed = true; changed;) {
        changed = false;
        for (const id of pendingGoals(s)) {
            const { n, of } = goalProgress(s, id);
            if (n < of) continue;
            s.goalsDone.push(id);
            pushLog(s, { kind: 'goalDone', goal: id });
            giveReward(s, id);
            changed = true;
        }
    }
}
