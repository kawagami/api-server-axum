// 規則：難度只改這一支。不碰畫面、聲音與文字，發生的事放進 events 讓 session.ts 處理。

/** 一局幾秒（代表 9:00～18:00） */
export const DAY = 60;
/** 大家統一用這個月薪計分才能互比；自己的月薪只在結果頁換算 */
export const STD_SALARY = 40000;
/** 一倍時每秒偷多少 */
const RATE = (STD_SALARY / 22 / DAY) * 0.6;
/** 連續摸幾秒升一級 */
export const HEAT = 2.2;
/** 滑手機、吃泡麵、敷面膜、睡午覺、煮火鍋 */
export const LEVELS = 5;
/** 老闆看過來前幾秒內才放手算「好險」，倍率保留 */
const CLOSE = 0.45;
const CLOSE_BONUS = 40;
/** 摸不到這麼久就放手，不算好險 */
const CLOSE_MIN_HEAT = 0.6;
/** 看過來後容許晚放手幾秒 */
const GRACE = 0.1;
/** 每一級被抓時有幾種死因（文字在 messages） */
export const DEATHS = 3;
/** 稱號的分數上限，最後一個稱號沒有上限 */
const TITLE_LIMITS = [1, 250, 600, 1100, 1700, 2500, 3400];

export type Kind = "door" | "helper" | "twice" | "blinds" | "call" | "rise" | "ceiling";
/** helper 是阿姨或外送員，虛驚一場，不會抓人 */
export type BossKind = Exclude<Kind, "helper">;
/** from：第幾秒後才會出現；weight：出現機率比重 */
export const KINDS: Record<Kind, { from: number; weight: number }> = {
    door: { from: 0, weight: 3 },
    helper: { from: 7, weight: 2.2 },
    twice: { from: 11, weight: 2.4 },
    blinds: { from: 16, weight: 2.2 },
    call: { from: 22, weight: 2 },
    rise: { from: 28, weight: 2.2 },
    ceiling: { from: 36, weight: 2.4 },
};

/** 一次有人出現：t 開始有前兆，tel 秒後現身，danger 是不能摸魚的時段 */
export interface Visit {
    kind: Kind;
    t: number;
    tel: number;
    end: number;
    danger: [from: number, to: number][];
    drink: boolean;
    death: number;
}
export interface Outcome {
    /** 被誰抓到；null 是撐到下班 */
    by: Visit | null;
    level: number;
    best: number;
    score: number;
    /** 摸了幾秒 */
    slack: number;
    close: number;
}
export type GameEvent = "press" | "release" | "look" | "close" | "level" | "caught" | "win";

export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** 第幾個稱號 */
export const titleIndex = (score: number) => {
    const i = TITLE_LIMITS.findIndex((max) => score < max);
    return i < 0 ? TITLE_LIMITS.length : i;
};

/** mulberry32：同一個 seed 每台裝置都得到同一串數字 */
function rng(seed: number) {
    let s = seed;
    return () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 同一個 seed 排出同一天：挑戰連結靠這個讓兩個人遇到一樣的老闆 */
export function plan(seed: number): Visit[] {
    const r = rng(seed);
    const out: Visit[] = [];
    const seen = new Set<Kind>(["door"]);
    let t = 3.4;
    let last: Kind | null = null;
    while (t < DAY - 2.5) {
        const k = t / DAY;
        let kind: Kind = "door";
        if (out.length) {
            const pool = (Object.keys(KINDS) as Kind[]).filter((n) => KINDS[n].from <= t && n !== last);
            // 還沒出現過的加重，一局裡盡量看到每一種
            const weight = (n: Kind) => KINDS[n].weight * (seen.has(n) ? 1 : 4);
            let pick = r() * pool.reduce((sum, n) => sum + weight(n), 0);
            kind = pool.find((n) => (pick -= weight(n)) < 0) ?? pool[0];
        }
        seen.add(kind);
        last = kind;
        const tel = (kind === "call" ? lerp(1.8, 1.2, k) : lerp(1.35, 0.7, k)) * lerp(0.8, 1.25, r());
        const look = lerp(0.9, 1.7, r());
        const visit: Visit = { kind, t, tel, end: 0, danger: [], drink: r() < 0.5, death: Math.floor(r() * DEATHS) };
        const shown = t + tel;
        if (kind === "helper") {
            visit.end = shown + 1.1;
        } else {
            visit.danger.push([shown, shown + look]);
            if (kind === "twice") {
                const again = shown + look + lerp(0.7, 1.15, r());
                visit.danger.push([again, again + 1]);
            }
            visit.end = visit.danger[visit.danger.length - 1][1] + 0.35;
        }
        out.push(visit);
        t = visit.end + lerp(lerp(1.5, 4, r()), lerp(0.7, 2.6, r()), k);
    }
    return out;
}

/** 一局的狀態。第一次按下才開始計時 */
export class Game {
    readonly plan: Visit[];
    t = 0;
    held = false;
    started = false;
    /** 這次連續摸了幾秒，決定等級 */
    heat = 0;
    /** 「好險」後留給下一次按住的 heat */
    keep = 0;
    score = 0;
    over: Outcome | null = null;
    readonly events: GameEvent[] = [];
    private slack = 0;
    private close = 0;
    private best = 0;
    private released = -9;
    private pending = 0;

    constructor(readonly seed: number) {
        this.plan = plan(seed);
    }
    get level() { return Math.min(LEVELS - 1, Math.floor(this.heat / HEAT)); }
    get current() { return this.plan.find((e) => this.t >= e.t && this.t < e.end) ?? null; }
    get danger() { return this.plan.some((e) => e.danger.some(([a, b]) => this.t >= a && this.t < b)); }

    press() {
        if (this.over || this.held) return;
        this.started = true;
        this.held = true;
        this.heat = this.keep;
        this.keep = 0;
        this.events.push("press");
    }
    release() {
        if (!this.held) return;
        this.held = false;
        this.released = this.t;
        this.pending = this.heat;
        this.heat = 0;
        this.events.push("release");
    }
    step(dt: number) {
        if (!this.started || this.over) return;
        const before = this.t;
        this.t += dt;
        for (const e of this.plan) {
            for (const [a, b] of e.danger) {
                if (before < a && this.t >= a) this.look(a);
                if (this.held && this.t >= a + GRACE && this.t < b) return this.finish(e);
            }
        }
        if (this.held) {
            const was = this.level;
            this.heat += dt;
            this.slack += dt;
            this.score += RATE * (this.level + 1) * dt;
            this.best = Math.max(this.best, this.level);
            if (this.level > was) this.events.push("level");
        }
        if (this.t >= DAY) this.finish(null);
    }
    /** 老闆在 at 這一刻看過來 */
    private look(at: number) {
        this.events.push("look");
        if (this.held || at - this.released >= CLOSE || this.pending <= CLOSE_MIN_HEAT) return;
        this.keep = this.pending;
        this.pending = 0;
        this.close++;
        this.score += CLOSE_BONUS;
        this.events.push("close");
    }
    private finish(by: Visit | null) {
        this.over = {
            by, level: this.level, best: this.best, score: Math.round(this.score), slack: this.slack, close: this.close,
        };
        this.events.push(by ? "caught" : "win");
    }
}
