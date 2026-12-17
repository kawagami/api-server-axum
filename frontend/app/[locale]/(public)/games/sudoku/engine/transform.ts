// 數獨的等價變形：換數字、換同一帶內的行列、換整帶、轉置。變形後仍是唯一解，需要的技巧也不變，
// 所以題庫只存原題，遊玩時變出看起來完全不同的盤面。

import { CELLS } from './grid';
import type { Rng } from './rng';

/** 9 條線的新順序：三帶互換，帶內三條互換 */
const lineOrder = (rng: Rng) => rng.shuffle([0, 1, 2]).flatMap(band => rng.shuffle([0, 1, 2]).map(l => band * 3 + l));

export function transform(puzzle: readonly number[], rng: Rng): number[] {
    const digits = [0, ...rng.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])];
    const rows = lineOrder(rng);
    const cols = lineOrder(rng);
    const transpose = rng.int(2) === 1;
    return Array.from({ length: CELLS }, (_, i) => {
        const r = rows[Math.floor(i / 9)];
        const c = cols[i % 9];
        return digits[puzzle[transpose ? c * 9 + r : r * 9 + c]];
    });
}
