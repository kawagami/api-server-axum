// mulberry32：32-bit 狀態的 PRNG。狀態存進存檔，同一份存檔跑同樣的 tick 數一定得到同樣的結果。

/** 回傳 [下一個狀態, 0 ≤ x < 1 的亂數] */
export function nextRandom(state: number): [number, number] {
    const next = (state + 0x6d2b79f5) | 0;
    let r = Math.imul(next ^ (next >>> 15), 1 | next);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return [next, ((r ^ (r >>> 14)) >>> 0) / 4294967296];
}
