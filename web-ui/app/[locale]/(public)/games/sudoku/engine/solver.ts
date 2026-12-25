// 回溯解題器：驗證唯一解、算出答案。不管「人怎麼解」，那是 techniques.ts。

import { CELLS, PEERS, bit, candidatesOf, conflictsOf, popcount } from './grid';
import type { Rng } from './rng';

/** 找最多 limit 組解。rng 有給時同一格的嘗試順序隨機（產生完整盤面用） */
function search(values: readonly number[], limit: number, rng?: Rng): number[][] {
    if (conflictsOf(values).size > 0) return [];
    const grid = [...values];
    const cands = candidatesOf(values);
    const found: number[][] = [];

    const step = (): void => {
        let best = -1;
        let bestCount = 10;
        for (let i = 0; i < CELLS; i++) {
            if (grid[i]) continue;
            const n = popcount(cands[i]);
            if (n === 0) return;
            if (n < bestCount) {
                best = i;
                bestCount = n;
                if (n === 1) break;
            }
        }
        if (best === -1) {
            found.push([...grid]);
            return;
        }
        let digits = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(d => cands[best] & bit(d));
        if (rng) digits = rng.shuffle(digits);
        for (const d of digits) {
            const changed: number[] = [];
            grid[best] = d;
            for (const p of PEERS[best]) {
                if (!grid[p] && cands[p] & bit(d)) {
                    cands[p] &= ~bit(d);
                    changed.push(p);
                }
            }
            step();
            grid[best] = 0;
            for (const p of changed) cands[p] |= bit(d);
            if (found.length >= limit) return;
        }
    };
    step();
    return found;
}

/** 恰好一組解時回傳答案，無解或多解回 null */
export function solveUnique(values: readonly number[]): number[] | null {
    const found = search(values, 2);
    return found.length === 1 ? found[0] : null;
}

export function randomSolution(rng: Rng): number[] {
    return search(new Array<number>(CELLS).fill(0), 1, rng)[0];
}
