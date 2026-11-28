// 對一個回合跑遍所有亂數（900..1099，共 200 種），給出保底 / 平均 / 最佳與擊殺機率。
// 近似：同一回合多發寶具視為同一個亂數（完全相關）。單發寶具時是精確值。

import { simulateTurn } from "./battle";
import { RANDOM_MAX, RANDOM_MIN } from "./constants";
import type { BattleSetup, BattleState, TurnPlan, TurnReport } from "./types";

export interface TurnAnalysis {
    /** 亂數 0.9：下一回合沿用這個狀態（保守路線） */
    worst: { state: BattleState; report: TurnReport };
    average: { state: BattleState; report: TurnReport };
    best: { state: BattleState; report: TurnReport };
    /** 回合開始時場上每個敵人被擊殺的機率（0..1） */
    killChance: number[];
    /** 清場機率 */
    clearChance: number;
}

export function analyzeTurn(setup: BattleSetup, state: BattleState, plan: TurnPlan): TurnAnalysis {
    const enemyCount = state.enemies.length;
    const kills = new Array<number>(enemyCount).fill(0);
    let clears = 0;
    let total = 0;
    for (let r = RANDOM_MIN; r < RANDOM_MAX; r++) {
        const { report } = simulateTurn(setup, state, plan, r);
        total++;
        if (report.waveCleared) clears++;
        const killed = new Set<number>();
        for (const np of report.nps) for (const t of np.targets) if (t.killed) killed.add(t.enemy);
        // 回合開始前就已經死掉的敵人不會出現在 targets，這裡只統計活著的
        for (const idx of killed) kills[idx]++;
    }
    return {
        worst: simulateTurn(setup, state, plan, RANDOM_MIN),
        average: simulateTurn(setup, state, plan, 1000),
        best: simulateTurn(setup, state, plan, RANDOM_MAX - 1),
        killChance: kills.map((k, idx) => (state.enemies[idx].hp <= 0 ? 1 : k / total)),
        clearChance: clears / total,
    };
}
