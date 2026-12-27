// 挑戰連結：`#d=<seed>.<分數>`。同一個 seed 會遇到同一天的老闆；放在 # 後面，不會送到伺服器。
export interface Dare { seed: number; score: number }

export function parseDare(hash: string): Dare | null {
    const m = /^#d=(\d{1,10})\.(\d{1,6})$/.exec(hash);
    return m ? { seed: Number(m[1]), score: Number(m[2]) } : null;
}
export const dareHash = ({ seed, score }: Dare) => `#d=${seed}.${score}`;
