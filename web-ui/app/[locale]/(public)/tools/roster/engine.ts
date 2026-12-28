/**
 * 排班的求解引擎（純 TS，不碰 React / DOM / 時鐘，可單測）。
 *
 * **為什麼不用舊版的環狀 pattern**（2026-12 以前後端 `POST /roster` 的做法）：那個構造保證每日人數恆定，
 * 代價是完全不能有個人限制。醫院輪班的起點正好是個人限制（預假、固定班、只能上白班的人），所以改成局部搜尋：
 * 先用貪婪法排出一份，再用模擬退火反覆交換格子、壓低成本。
 *
 * 成本分兩級：
 * - **硬性**（`HARD`）：每班最少人數、禁止的接班、連續上班上限。一項違反比應休差三天還貴，
 *   所以搜尋會優先消掉它們，但不是絕對優先；消不掉（真的排不出來）的由 `checkRoster` 明確列出。
 * - **軟性**：應休天數（權重最高）、多出來的人力先給排在前面的班、各班與假日休假平均、
 *   上班段內少換班、避免「休 上 休」「上 休 上」的零碎排法。
 *
 * 格子值：0 = 休，1..S = 第 s 個上班班別（`shiftCount` = S），-1 = 請假（特休、病假等）。
 * 請假只會出現在鎖定的格子：不算上班人力、不算應休天數，但會中斷連續上班。
 * 月份各自排，但 1 日要接著上個月底：`prevLast`／`prevStreak` 讓不可接的班與連續上班跨月也算得到。
 * 只保證「不違反硬性規則、盡量公平」，不保證最佳解 —— 格子數與限制一多就沒有便宜的最佳解。
 */

export const OFF = 0;
/** 請假：不是上班、也不是例休（不計入應休天數），只會出現在 `fixed` */
export const LEAVE = -1;

export interface Problem {
    days: number;
    /** 上班班別數 S（格子值 1..S；0 = 休）。陣列順序 = 多出來的人力優先給誰 */
    shiftCount: number;
    /** [day][s]：第 s 班（0-based）當天最少人數 */
    need: number[][];
    /** [person][s]：可不可以上第 s 班 */
    allowed: boolean[][];
    /** 每人應休天數 */
    offTarget: number[];
    /** [from][to]（0-based 班別）：前一天上 from、隔天不可上 to */
    forbidden: boolean[][];
    maxConsecutive: number;
    /** [day]：假日（休假要平均分配） */
    holiday: boolean[];
    /** [person][day]：鎖定的格子（`LEAVE`、0..S），null = 交給引擎排 */
    fixed: (number | null)[][];
    /** [person]：上個月最後一天的格子（null = 沒有上個月的表或那格空著），1 日的接班要看它 */
    prevLast: (number | null)[];
    /** [person]：上個月底已經連續上班幾天，接到 1 日起算 */
    prevStreak: number[];
}

export type Issue =
    | { kind: "short"; day: number; shift: number; need: number; have: number }
    | { kind: "denied"; person: number; day: number; shift: number }
    | { kind: "transition"; person: number; day: number; from: number; to: number }
    /** `carried` = 其中有幾天是上個月底的（只有從 1 日開始的那段才有） */
    | { kind: "streak"; person: number; day: number; length: number; carried?: number }
    | { kind: "offCount"; person: number; target: number; actual: number };

const HARD = 1000;
const OFF_DEVIATION = 300;
const SHIFT_CHANGE = 4;
const ISOLATED_WORK = 6;
const ISOLATED_OFF = 3;
const FAIR_SHIFT = 3;
const FAIR_HOLIDAY = 2;
// 多出來的人力：前三種班第 s 班每多一人 s×100（白班 0），每種班再加平方項讓多的人平均散到各天。
// 100 夠大，白班要多出 25 人以上才會開始往小夜放 —— 夜班多排人是浪費也傷身，人很多時寧可全給白班
const EXTRA_STEP = 100;
const EXTRA_SQUARE = 2;
// 第 4 種班以後只再微幅加價：照樣每班加 100 會超過 OFF_DEVIATION，只能上那種班的人會被多排休假而不是去上班
const EXTRA_STEP_LATER = 15;

/** mulberry32：可重現的亂數，測試與「再排一次」都靠 seed */
export function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function extraCost(shift: number, extra: number): number {
    const step = Math.min(shift, 2) * EXTRA_STEP + Math.max(0, shift - 2) * EXTRA_STEP_LATER;
    return extra * step + extra * extra * EXTRA_SQUARE;
}

/** 一個人整列的成本（硬性：禁止接班、連續上限；軟性：應休、換班、零碎） */
function rowCost(p: Problem, row: readonly number[], person: number): number {
    const { days, forbidden, maxConsecutive } = p;
    let cost = 0;
    let streak = p.prevStreak[person];
    let off = 0;
    for (let d = 0; d < days; d++) {
        const v = row[d];
        if (v > 0) {
            streak++;
            if (streak > maxConsecutive) cost += HARD;
        } else {
            if (v === OFF) off++;
            streak = 0;
        }
        const prev = d > 0 ? row[d - 1] : p.prevLast[person];
        if (prev !== null && prev > 0 && v > 0) {
            if (forbidden[prev - 1][v - 1]) cost += HARD;
            else if (prev !== v) cost += SHIFT_CHANGE;
        }
        // 零碎排法只看月中：月尾不知道下個月
        if (d > 0 && d < days - 1) {
            const before = row[d - 1];
            const next = row[d + 1];
            if (v > 0 && before <= 0 && next <= 0) cost += ISOLATED_WORK;
            else if (v === OFF && before > 0 && next > 0) cost += ISOLATED_OFF;
        }
    }
    return cost + OFF_DEVIATION * Math.abs(off - p.offTarget[person]);
}

function colCost(p: Problem, counts: readonly number[], day: number): number {
    let cost = 0;
    for (let s = 0; s < p.shiftCount; s++) {
        const diff = counts[s] - p.need[day][s];
        cost += diff < 0 ? -diff * HARD : extraCost(s, diff);
    }
    return cost;
}

/** 平方離差和：Σc² − (Σc)²/n */
function spread(sum: number, sumSq: number, n: number): number {
    return n > 0 ? sumSq - (sum * sum) / n : 0;
}

export interface Solver {
    /** 跑最多 n 次迭代，回傳是否已跑完 */
    run(n: number): boolean;
    /** 0..1 */
    progress(): number;
    /** 目前找到最好的一份（[person][day]） */
    best(): number[][];
    bestCost(): number;
}

/** 初解裡還沒分配的格子 */
const UNSET = -2;

/** 貪婪初解：先照應休天數把休假平均散開，再逐日依「最難補的班先補」分配人 */
function initialGrid(p: Problem, random: () => number): number[][] {
    const people = p.allowed.length;
    const { days, shiftCount } = p;
    const grid = p.fixed.map(row => row.map(v => (v === null ? UNSET : v)));

    for (let i = 0; i < people; i++) {
        const row = grid[i];
        if (!p.allowed[i].some(Boolean)) {
            for (let d = 0; d < days; d++) if (row[d] === UNSET) row[d] = OFF;
            continue;
        }
        const free = [];
        let fixedOff = 0;
        for (let d = 0; d < days; d++) {
            if (row[d] === UNSET) free.push(d);
            else if (row[d] === OFF) fixedOff++;
        }
        const want = Math.max(0, Math.min(free.length, p.offTarget[i] - fixedOff));
        // 每人錯開起點，避免大家同一天休
        const offset = random();
        for (let k = 0; k < want; k++) {
            const d = free[Math.floor(((k + offset) * free.length) / want) % free.length];
            if (row[d] === UNSET) row[d] = OFF;
        }
    }

    const shiftCounts = Array.from({ length: people }, () => new Array<number>(shiftCount).fill(0));
    for (let d = 0; d < days; d++) {
        const counts = new Array<number>(shiftCount).fill(0);
        const pool: number[] = [];
        for (let i = 0; i < people; i++) {
            const v = grid[i][d];
            if (v > 0) counts[v - 1]++;
            else if (v === UNSET) pool.push(i);
        }
        // 可上的人最少的班先補
        const order = Array.from({ length: shiftCount }, (_, s) => s).sort(
            (a, b) => pool.filter(i => p.allowed[i][a]).length - pool.filter(i => p.allowed[i][b]).length,
        );
        for (const s of order) {
            while (counts[s] < p.need[d][s]) {
                let pick = -1;
                for (const i of pool) {
                    if (!p.allowed[i][s]) continue;
                    if (pick < 0 || shiftCounts[i][s] < shiftCounts[pick][s]) pick = i;
                }
                if (pick < 0) break;
                pool.splice(pool.indexOf(pick), 1);
                grid[pick][d] = s + 1;
                counts[s]++;
                shiftCounts[pick][s]++;
            }
        }
        // 剩下的人給排在前面、自己能上的班
        for (const i of pool) {
            const s = p.allowed[i].findIndex(Boolean);
            grid[i][d] = s + 1;
            shiftCounts[i][s]++;
        }
    }
    return grid;
}

export function createSolver(p: Problem, seed: number, iterations?: number): Solver {
    const random = rng(seed);
    const people = p.allowed.length;
    const { days, shiftCount } = p;
    const total = iterations ?? Math.max(60_000, people * days * 250);

    const grid = initialGrid(p, random);
    const free: [number, number][] = [];
    for (let i = 0; i < people; i++) for (let d = 0; d < days; d++) if (p.fixed[i][d] === null) free.push([i, d]);
    const freeDaysOf = Array.from({ length: people }, (_, i) =>
        Array.from({ length: days }, (_, d) => d).filter(d => p.fixed[i][d] === null),
    );
    const freePeopleOn = Array.from({ length: days }, (_, d) =>
        Array.from({ length: people }, (_, i) => i).filter(i => p.fixed[i][d] === null),
    );
    const choices = p.allowed.map(row => [OFF, ...row.flatMap((ok, s) => (ok ? [s + 1] : []))]);

    // ---- 增量狀態 ----
    const dayCounts = Array.from({ length: days }, () => new Array<number>(shiftCount).fill(0));
    const personCounts = Array.from({ length: people }, () => new Array<number>(shiftCount).fill(0));
    const holidayOff = new Array<number>(people).fill(0);
    for (let i = 0; i < people; i++) {
        for (let d = 0; d < days; d++) {
            const v = grid[i][d];
            if (v > 0) {
                dayCounts[d][v - 1]++;
                personCounts[i][v - 1]++;
            } else if (v === OFF && p.holiday[d]) holidayOff[i]++;
        }
    }
    // 只會上一種班的人（固定大夜、只上白班）不列入該班的公平比較，否則會把別人的平均拉偏
    const fairGroup = Array.from({ length: shiftCount }, (_, s) =>
        Array.from({ length: people }, (_, i) => i).filter(
            i => p.allowed[i][s] && p.allowed[i].filter(Boolean).length > 1,
        ),
    );
    const inFair = Array.from({ length: shiftCount }, (_, s) => {
        const set = new Array<boolean>(people).fill(false);
        for (const i of fairGroup[s]) set[i] = true;
        return set;
    });
    const fairSum = new Array<number>(shiftCount).fill(0);
    const fairSq = new Array<number>(shiftCount).fill(0);
    for (let s = 0; s < shiftCount; s++) {
        for (const i of fairGroup[s]) {
            fairSum[s] += personCounts[i][s];
            fairSq[s] += personCounts[i][s] ** 2;
        }
    }
    let holSum = holidayOff.reduce((a, b) => a + b, 0);
    let holSq = holidayOff.reduce((a, b) => a + b * b, 0);

    const fairCost = () => {
        let cost = 0;
        for (let s = 0; s < shiftCount; s++) cost += FAIR_SHIFT * spread(fairSum[s], fairSq[s], fairGroup[s].length);
        return cost + FAIR_HOLIDAY * spread(holSum, holSq, people);
    };

    const rowCache = grid.map((row, i) => rowCost(p, row, i));
    const colCache = dayCounts.map((counts, d) => colCost(p, counts, d));
    let current = rowCache.reduce((a, b) => a + b, 0) + colCache.reduce((a, b) => a + b, 0) + fairCost();

    let best = grid.map(row => row.slice());
    let bestCost = current;
    let iteration = 0;

    /** 改一格並同步所有計數（不算成本） */
    const setCell = (i: number, d: number, v: number) => {
        const old = grid[i][d];
        if (old === v) return;
        if (old > 0) {
            const s = old - 1;
            dayCounts[d][s]--;
            if (inFair[s][i]) {
                fairSq[s] -= 2 * personCounts[i][s] - 1;
                fairSum[s]--;
            }
            personCounts[i][s]--;
        } else if (old === OFF && p.holiday[d]) {
            holSq -= 2 * holidayOff[i] - 1;
            holSum--;
            holidayOff[i]--;
        }
        if (v > 0) {
            const s = v - 1;
            dayCounts[d][s]++;
            if (inFair[s][i]) {
                fairSq[s] += 2 * personCounts[i][s] + 1;
                fairSum[s]++;
            }
            personCounts[i][s]++;
        } else if (v === OFF && p.holiday[d]) {
            holSq += 2 * holidayOff[i] + 1;
            holSum++;
            holidayOff[i]++;
        }
        grid[i][d] = v;
    };

    const T0 = 40;
    const T1 = 0.3;

    /** 套用一組改動，依退火準則決定留下或還原 */
    const attempt = (changes: [number, number, number][], temperature: number) => {
        const rows = [...new Set(changes.map(c => c[0]))];
        const cols = [...new Set(changes.map(c => c[1]))];
        const before =
            rows.reduce((a, i) => a + rowCache[i], 0) + cols.reduce((a, d) => a + colCache[d], 0) + fairCost();
        const previous = changes.map(([i, d]) => [i, d, grid[i][d]] as [number, number, number]);
        for (const [i, d, v] of changes) setCell(i, d, v);
        const newRows = rows.map(i => rowCost(p, grid[i], i));
        const newCols = cols.map(d => colCost(p, dayCounts[d], d));
        const after = newRows.reduce((a, b) => a + b, 0) + newCols.reduce((a, b) => a + b, 0) + fairCost();
        const delta = after - before;
        if (delta <= 0 || random() < Math.exp(-delta / temperature)) {
            rows.forEach((i, k) => (rowCache[i] = newRows[k]));
            cols.forEach((d, k) => (colCache[d] = newCols[k]));
            current += delta;
            if (current < bestCost - 1e-9) {
                bestCost = current;
                best = grid.map(row => row.slice());
            }
        } else {
            for (let k = previous.length - 1; k >= 0; k--) setCell(...previous[k]);
        }
    };

    const step = (temperature: number) => {
        if (!free.length) return;
        const r = random();
        if (r < 0.45) {
            // 同一天兩人互換：當天各班人數不變
            const d = Math.floor(random() * days);
            const pool = freePeopleOn[d];
            if (pool.length < 2) return;
            const a = pool[Math.floor(random() * pool.length)];
            const b = pool[Math.floor(random() * pool.length)];
            const va = grid[a][d];
            const vb = grid[b][d];
            if (a === b || va === vb) return;
            if ((vb > 0 && !p.allowed[a][vb - 1]) || (va > 0 && !p.allowed[b][va - 1])) return;
            attempt([[a, d, vb], [b, d, va]], temperature);
        } else if (r < 0.8) {
            // 同一人兩天互換：這個人的休假與各班天數不變
            const i = Math.floor(random() * people);
            const pool = freeDaysOf[i];
            if (pool.length < 2) return;
            const d1 = pool[Math.floor(random() * pool.length)];
            const d2 = pool[Math.floor(random() * pool.length)];
            const v1 = grid[i][d1];
            const v2 = grid[i][d2];
            if (d1 === d2 || v1 === v2) return;
            attempt([[i, d1, v2], [i, d2, v1]], temperature);
        } else {
            const [i, d] = free[Math.floor(random() * free.length)];
            const options = choices[i];
            const v = options[Math.floor(random() * options.length)];
            if (v === grid[i][d]) return;
            attempt([[i, d, v]], temperature);
        }
    };

    return {
        run(n) {
            const end = Math.min(total, iteration + n);
            for (; iteration < end; iteration++) {
                step(T0 * Math.pow(T1 / T0, iteration / total));
            }
            return iteration >= total;
        },
        progress: () => iteration / total,
        best: () => best.map(row => row.slice()),
        bestCost: () => bestCost,
    };
}

/** 一次跑完（測試用；UI 要分段跑才不會卡住畫面） */
export function solve(p: Problem, seed: number, iterations?: number): number[][] {
    const solver = createSolver(p, seed, iterations);
    while (!solver.run(50_000));
    return solver.best();
}

/**
 * 檢查一份排好的班表違反了哪些規則（自動排完、手動改完都用這支）。
 * 有空格（null）的人不檢查應休天數，有空格的那天不檢查人力 —— 還沒排完的表報人力不足沒有意義。
 */
export function checkRoster(p: Problem, grid: readonly (readonly (number | null)[])[]): Issue[] {
    const issues: Issue[] = [];
    const { days, shiftCount } = p;

    for (let d = 0; d < days; d++) {
        if (grid.some(row => row[d] === null)) continue;
        for (let s = 0; s < shiftCount; s++) {
            const have = grid.filter(row => row[d] === s + 1).length;
            if (have < p.need[d][s]) issues.push({ kind: "short", day: d, shift: s, need: p.need[d][s], have });
        }
    }

    const working = (v: number | null) => v !== null && v > 0;
    grid.forEach((row, person) => {
        // 連續上班：一段只報一次，day = 這段的起點
        for (let start = 0; start < days; ) {
            if (!working(row[start])) {
                start++;
                continue;
            }
            let end = start;
            while (end < days && working(row[end])) end++;
            const carried = start === 0 ? p.prevStreak[person] : 0;
            const length = end - start + carried;
            if (length > p.maxConsecutive) {
                issues.push({ kind: "streak", person, day: start, length, ...(carried ? { carried } : {}) });
            }
            start = end;
        }
        for (let d = 0; d < days; d++) {
            const v = row[d];
            const prev = d > 0 ? row[d - 1] : p.prevLast[person];
            if (v !== null && v > 0 && !p.allowed[person][v - 1]) issues.push({ kind: "denied", person, day: d, shift: v - 1 });
            if (prev !== null && prev > 0 && v !== null && v > 0 && p.forbidden[prev - 1][v - 1]) {
                issues.push({ kind: "transition", person, day: d, from: prev - 1, to: v - 1 });
            }
        }
        if (!row.includes(null)) {
            const actual = row.filter(v => v === OFF).length;
            if (actual !== p.offTarget[person]) {
                issues.push({ kind: "offCount", person, target: p.offTarget[person], actual });
            }
        }
    });

    return issues;
}
