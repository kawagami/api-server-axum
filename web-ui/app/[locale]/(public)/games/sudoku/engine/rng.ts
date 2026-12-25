// 帶種子的亂數。每日一題靠它讓所有人拿到同一盤，所以不能用 Math.random，演算法也不能改
// （改了同一天前後載入的人會拿到不同的題目）。

/** FNV-1a 32 bit */
export function hashSeed(text: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
}

export interface Rng {
    /** 0 ≤ 回傳值 < n 的整數 */
    int: (n: number) => number;
    shuffle: <T>(list: readonly T[]) => T[];
}

/** mulberry32 */
export function createRng(seed: number): Rng {
    let a = seed >>> 0;
    const int = (n: number) => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
    };
    const shuffle = <T>(list: readonly T[]): T[] => {
        const out = [...list];
        for (let i = out.length - 1; i > 0; i--) {
            const j = int(i + 1);
            [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
    };
    return { int, shuffle };
}
