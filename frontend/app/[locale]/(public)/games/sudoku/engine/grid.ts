// 盤面的共用常數與位元運算。盤面一律是長度 81 的陣列（列優先），0 = 空格；候選數用 9 bit 遮罩（bit 0 = 數字 1）。

export const SIZE = 9;
export const CELLS = 81;
/** 1–9 全部都可能 */
export const ALL = 0x1ff;

export const DIFFICULTIES = ['easy', 'medium', 'hard', 'expert'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const rowOf = (i: number) => Math.floor(i / SIZE);
export const colOf = (i: number) => i % SIZE;
export const boxOf = (i: number) => Math.floor(rowOf(i) / 3) * 3 + Math.floor(colOf(i) / 3);
export const bit = (digit: number) => 1 << (digit - 1);

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** 27 個單位：0–8 列、9–17 行、18–26 宮 */
export const UNITS: readonly (readonly number[])[] = [
    ...range(9).map(r => range(9).map(c => r * 9 + c)),
    ...range(9).map(c => range(9).map(r => r * 9 + c)),
    ...range(9).map(b => range(CELLS).filter(i => boxOf(i) === b)),
];

/** 每格的 20 個同列／同行／同宮的格子（不含自己） */
export const PEERS: readonly (readonly number[])[] = range(CELLS).map(i =>
    range(CELLS).filter(j => j !== i && (rowOf(i) === rowOf(j) || colOf(i) === colOf(j) || boxOf(i) === boxOf(j))));

const POPCOUNT = range(512).map(m => {
    let n = 0;
    for (let x = m; x; x &= x - 1) n++;
    return n;
});
export const popcount = (mask: number) => POPCOUNT[mask];

/** 只剩一個 bit 的遮罩 → 數字 */
export const digitOf = (mask: number) => 32 - Math.clz32(mask);

export const digitsOf = (mask: number) => range(9).filter(d => mask & (1 << d)).map(d => d + 1);

/** 同列／同行／同宮裡重複的格子 */
export function conflictsOf(values: readonly number[]): Set<number> {
    const bad = new Set<number>();
    for (const unit of UNITS) {
        const seen = new Map<number, number>();
        for (const i of unit) {
            const v = values[i];
            if (!v) continue;
            const first = seen.get(v);
            if (first === undefined) seen.set(v, i);
            else {
                bad.add(first);
                bad.add(i);
            }
        }
    }
    return bad;
}

/** 每格依規則還能放的數字；已填的格子是 0 */
export function candidatesOf(values: readonly number[]): number[] {
    return range(CELLS).map(i => {
        if (values[i]) return 0;
        let mask = ALL;
        for (const p of PEERS[i]) if (values[p]) mask &= ~bit(values[p]);
        return mask;
    });
}
