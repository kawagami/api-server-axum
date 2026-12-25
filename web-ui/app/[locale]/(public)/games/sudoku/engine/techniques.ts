// 用人會用的技巧解題，不猜。兩個用途：
//   1. 判難度：需要的最難技巧決定難度（提示數少不等於難）
//   2. 提示：從玩家目前的盤面找下一個推得出來的格子

import { ALL, CELLS, PEERS, UNITS, bit, boxOf, candidatesOf, colOf, digitOf, digitsOf, popcount, rowOf, type Difficulty } from './grid';

/** 由易到難；解題時永遠先用前面的 */
export const TECHNIQUES = [
    'hiddenSingle', 'nakedSingle',
    'lockedCandidates', 'nakedPair', 'hiddenPair', 'nakedTriple', 'hiddenTriple',
    'xWing', 'xyWing', 'swordfish',
] as const;
export type Technique = (typeof TECHNIQUES)[number];

type Elimination = Exclude<Technique, 'hiddenSingle' | 'nakedSingle'>;

/** 技巧分級：1 = 唯一數、2 = 區塊與數組、3 = 魚與翼 */
export function tierOf(technique: Technique): 1 | 2 | 3 {
    const i = TECHNIQUES.indexOf(technique);
    return i < 2 ? 1 : i < 7 ? 2 : 3;
}

function combos(list: readonly number[], size: number): number[][] {
    if (size === 0) return [[]];
    return list.flatMap((x, i) => combos(list.slice(i + 1), size - 1).map(rest => [x, ...rest]));
}

/** 把 cells 裡的 mask 候選刪掉，有刪到才回 true */
function remove(cands: number[], cells: Iterable<number>, mask: number): boolean {
    let changed = false;
    for (const i of cells) {
        if (cands[i] & mask) {
            cands[i] &= ~mask;
            changed = true;
        }
    }
    return changed;
}

/** 某數字限縮在宮與行列的交集：交集以外的候選刪掉（兩個方向） */
function lockedCandidates(cands: number[]): boolean {
    for (let u = 0; u < 27; u++) {
        for (let d = 1; d <= 9; d++) {
            const cells = UNITS[u].filter(i => cands[i] & bit(d));
            if (cells.length < 2 || cells.length > 3) continue;
            const targets = u >= 18
                ? [cells.every(i => rowOf(i) === rowOf(cells[0])) ? rowOf(cells[0]) : -1,
                    cells.every(i => colOf(i) === colOf(cells[0])) ? 9 + colOf(cells[0]) : -1]
                : [cells.every(i => boxOf(i) === boxOf(cells[0])) ? 18 + boxOf(cells[0]) : -1];
            for (const t of targets) {
                if (t >= 0 && remove(cands, UNITS[t].filter(i => !cells.includes(i)), bit(d))) return true;
            }
        }
    }
    return false;
}

/** n 格合計只有 n 種候選 → 同單位其他格刪掉這些數字 */
function nakedSubset(cands: number[], size: number): boolean {
    for (const unit of UNITS) {
        const open = unit.filter(i => popcount(cands[i]) >= 2 && popcount(cands[i]) <= size);
        for (const combo of combos(open, size)) {
            const mask = combo.reduce((m, i) => m | cands[i], 0);
            if (popcount(mask) === size && remove(cands, unit.filter(i => !combo.includes(i)), mask)) return true;
        }
    }
    return false;
}

/** n 個數字只能放在 n 格 → 這些格刪掉其他候選 */
function hiddenSubset(cands: number[], size: number): boolean {
    for (const unit of UNITS) {
        const digits = digitsOf(ALL).filter(d => {
            const n = unit.filter(i => cands[i] & bit(d)).length;
            return n >= 2 && n <= size;
        });
        for (const combo of combos(digits, size)) {
            const mask = combo.reduce((m, d) => m | bit(d), 0);
            const cells = unit.filter(i => cands[i] & mask);
            if (cells.length === size && remove(cands, cells, ALL & ~mask)) return true;
        }
    }
    return false;
}

/** X-Wing（2）／劍魚（3）：某數字在 n 列裡只出現在同樣的 n 行 → 那些行的其他列刪掉，行列互換亦同 */
function fish(cands: number[], size: number): boolean {
    for (const byRow of [true, false]) {
        const base = byRow ? 0 : 9;
        const cover = byRow ? 9 : 0;
        const crossOf = byRow ? colOf : rowOf;
        for (let d = 1; d <= 9; d++) {
            const lines: number[] = [];
            const spots: number[] = [];
            for (let l = 0; l < 9; l++) {
                const mask = UNITS[base + l].reduce((m, i) => (cands[i] & bit(d) ? m | (1 << crossOf(i)) : m), 0);
                spots.push(mask);
                if (popcount(mask) >= 2 && popcount(mask) <= size) lines.push(l);
            }
            for (const combo of combos(lines, size)) {
                const mask = combo.reduce((m, l) => m | spots[l], 0);
                if (popcount(mask) !== size) continue;
                const own = new Set(combo.flatMap(l => [...UNITS[base + l]]));
                const targets = digitsOf(mask).flatMap(x => UNITS[cover + x - 1].filter(i => !own.has(i)));
                if (remove(cands, targets, bit(d))) return true;
            }
        }
    }
    return false;
}

/** XY-Wing：樞紐 xy 看得到 xz 與 yz → 同時看得到兩翼的格子不會是 z */
function xyWing(cands: number[]): boolean {
    for (let pivot = 0; pivot < CELLS; pivot++) {
        if (popcount(cands[pivot]) !== 2) continue;
        const wings = PEERS[pivot].filter(i => popcount(cands[i]) === 2 && popcount(cands[i] & cands[pivot]) === 1);
        for (const [a, b] of combos(wings, 2)) {
            // 兩翼各與樞紐共用一個數字；彼此只共用一個、且不在樞紐裡，就是 z
            const z = cands[a] & cands[b];
            if (popcount(z) !== 1 || z & cands[pivot]) continue;
            if (remove(cands, PEERS[a].filter(i => i !== pivot && PEERS[b].includes(i)), z)) return true;
        }
    }
    return false;
}

const ELIMINATIONS: readonly [Elimination, (cands: number[]) => boolean][] = [
    ['lockedCandidates', lockedCandidates],
    ['nakedPair', c => nakedSubset(c, 2)],
    ['hiddenPair', c => hiddenSubset(c, 2)],
    ['nakedTriple', c => nakedSubset(c, 3)],
    ['hiddenTriple', c => hiddenSubset(c, 3)],
    ['xWing', c => fish(c, 2)],
    ['xyWing', xyWing],
    ['swordfish', c => fish(c, 3)],
];

export interface Placement {
    cell: number;
    digit: number;
    technique: 'hiddenSingle' | 'nakedSingle';
    /** hiddenSingle 的所在單位（UNITS 的索引）；nakedSingle 是 null */
    unit: number | null;
}

function findSingle(cands: readonly number[]): Placement | null {
    // 先看宮再看行列：人也是這樣找，提示比較好懂
    for (let k = 0; k < 27; k++) {
        const u = (k + 18) % 27;
        for (let d = 1; d <= 9; d++) {
            const cells = UNITS[u].filter(i => cands[i] & bit(d));
            if (cells.length === 1) return { cell: cells[0], digit: d, technique: 'hiddenSingle', unit: u };
        }
    }
    const cell = cands.findIndex(m => popcount(m) === 1);
    return cell === -1 ? null : { cell, digit: digitOf(cands[cell]), technique: 'nakedSingle', unit: null };
}

function harder(a: Technique, b: Technique): Technique {
    return TECHNIQUES.indexOf(a) >= TECHNIQUES.indexOf(b) ? a : b;
}

interface Step extends Placement {
    /** 推到這一格用過的最難技巧 */
    hardest: Technique;
}

/** 刪候選直到出現能填的格子；cands 會被改動。這些技巧都推不出來時回 null */
function advance(cands: number[]): Step | null {
    let hardest: Technique | null = null;
    for (;;) {
        const single = findSingle(cands);
        if (single) return { ...single, hardest: hardest ? harder(hardest, single.technique) : single.technique };
        const used = ELIMINATIONS.find(([, apply]) => apply(cands));
        if (!used) return null;
        hardest = hardest ? harder(hardest, used[0]) : used[0];
    }
}

/** 從目前盤面（必須沒有填錯）找下一步 */
export function nextStep(values: readonly number[]): Step | null {
    return advance(candidatesOf(values));
}

/** 解完整盤需要的最難技巧；這些技巧解不完回 null */
export function hardestTechnique(puzzle: readonly number[]): Technique | null {
    const cands = candidatesOf(puzzle);
    let left = puzzle.filter(v => v === 0).length;
    let hardest: Technique = 'hiddenSingle';
    while (left > 0) {
        const step = advance(cands);
        if (!step) return null;
        hardest = harder(hardest, step.hardest);
        cands[step.cell] = 0;
        remove(cands, PEERS[step.cell], bit(step.digit));
        left--;
    }
    return hardest;
}

/** 初級與中級都只用唯一數，差在提示數；初級的下限高於中級的上限 */
export const EASY_MIN_GIVENS = 36;
export const MEDIUM_MAX_GIVENS = 32;

/** 題目屬於哪個難度；解不完、或落在初級與中級之間的空隙回 null */
export function gradeOf(puzzle: readonly number[]): Difficulty | null {
    const hardest = hardestTechnique(puzzle);
    if (!hardest) return null;
    const tier = tierOf(hardest);
    if (tier === 3) return 'expert';
    if (tier === 2) return 'hard';
    const givens = puzzle.filter(v => v > 0).length;
    if (givens >= EASY_MIN_GIVENS) return 'easy';
    return givens <= MEDIUM_MAX_GIVENS ? 'medium' : null;
}
