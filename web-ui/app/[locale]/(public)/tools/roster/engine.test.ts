import { describe, expect, it } from "vitest";
import { checkRoster, LEAVE, OFF, solve, type Problem } from "./engine";

const D = 1;
const E = 2;
const N = 3;

/** 三班制：白／小夜／大夜，禁止 小夜→白、大夜→白、大夜→小夜 */
function ward({
    people = 20,
    days = 31,
    weekday = [5, 4, 3],
    holidayNeed = [4, 3, 3],
    offTarget = 9,
    firstHoliday = 4,
}: {
    people?: number;
    days?: number;
    weekday?: number[];
    holidayNeed?: number[];
    offTarget?: number;
    firstHoliday?: number;
} = {}): Problem {
    const holiday = Array.from({ length: days }, (_, d) => (d - firstHoliday + 7) % 7 === 0 || (d - firstHoliday + 6) % 7 === 0);
    return {
        days,
        shiftCount: 3,
        need: holiday.map(h => (h ? holidayNeed : weekday)),
        allowed: Array.from({ length: people }, () => [true, true, true]),
        offTarget: new Array(people).fill(offTarget),
        forbidden: [
            [false, false, false],
            [true, false, false],
            [true, true, false],
        ],
        maxConsecutive: 6,
        holiday,
        fixed: Array.from({ length: people }, () => new Array(days).fill(null)),
        prevLast: new Array(people).fill(null),
        prevStreak: new Array(people).fill(0),
    };
}

const count = (row: number[], v: number) => row.filter(x => x === v).length;

describe("solve", () => {
    it("20 人 31 天三班，沒有任何違反", () => {
        const p = ward();
        const grid = solve(p, 1);
        expect(checkRoster(p, grid)).toEqual([]);
    });

    it("鎖定的格子（預假、固定班）原樣保留", () => {
        const p = ward();
        p.fixed[0][3] = OFF;
        p.fixed[0][4] = OFF;
        p.fixed[1][10] = N;
        p.fixed[2][0] = D;
        const grid = solve(p, 2);
        expect(grid[0][3]).toBe(OFF);
        expect(grid[0][4]).toBe(OFF);
        expect(grid[1][10]).toBe(N);
        expect(grid[2][0]).toBe(D);
        expect(checkRoster(p, grid)).toEqual([]);
    });

    it("請假格原樣保留，不算上班人力也不算休，應休天數照樣排滿", () => {
        const p = ward();
        for (let d = 8; d < 13; d++) p.fixed[0][d] = LEAVE;
        const grid = solve(p, 8);
        expect(grid[0].slice(8, 13)).toEqual(new Array(5).fill(LEAVE));
        expect(count(grid[0], OFF)).toBe(9);
        expect(checkRoster(p, grid)).toEqual([]);
    });

    it("接著上個月底：大夜接下來的 1 日不排白班、小夜；月底連上 6 天的人 1 日一定休", () => {
        const p = ward();
        p.prevLast[0] = N;
        p.prevLast[1] = N;
        p.prevStreak[2] = 6;
        const grid = solve(p, 9);
        expect([OFF, N]).toContain(grid[0][0]);
        expect([OFF, N]).toContain(grid[1][0]);
        expect(grid[2][0]).toBe(OFF);
        expect(checkRoster(p, grid)).toEqual([]);
    });

    it("只能上白班的人（組長）不會被排到夜班，固定大夜的人只上大夜", () => {
        const p = ward();
        p.allowed[0] = [true, false, false];
        p.allowed[1] = [false, false, true];
        p.allowed[2] = [false, false, true];
        const grid = solve(p, 3);
        expect(grid[0].every(v => v === OFF || v === D)).toBe(true);
        expect(grid[1].every(v => v === OFF || v === N)).toBe(true);
        expect(checkRoster(p, grid)).toEqual([]);
    });

    it("夜班平均：可輪三班的人之間，小夜、大夜天數差距不大", () => {
        const p = ward();
        const grid = solve(p, 4);
        for (const shift of [E, N]) {
            const per = grid.map(row => count(row, shift));
            expect(Math.max(...per) - Math.min(...per), `班別 ${shift}：${per}`).toBeLessThanOrEqual(3);
        }
    });

    it("多出來的人力優先給白班", () => {
        const p = ward();
        const grid = solve(p, 5);
        for (let d = 0; d < p.days; d++) {
            const evening = grid.filter(row => row[d] === E).length;
            const night = grid.filter(row => row[d] === N).length;
            expect(night).toBe(p.need[d][2]);
            expect(evening).toBeLessThanOrEqual(p.need[d][1] + 1);
        }
    });

    it("人力遠多於需求時，多的人全給白班，夜班剛好", () => {
        const p = ward({ weekday: [3, 2, 1], holidayNeed: [2, 1, 1] });
        const grid = solve(p, 6);
        expect(checkRoster(p, grid)).toEqual([]);
        for (let d = 0; d < p.days; d++) {
            expect(grid.filter(row => row[d] === E).length).toBe(p.need[d][1]);
            expect(grid.filter(row => row[d] === N).length).toBe(p.need[d][2]);
        }
    });

    it("同一個 seed 結果相同", () => {
        const p = ward({ people: 12, weekday: [3, 2, 2], holidayNeed: [2, 2, 2] });
        expect(solve(p, 7)).toEqual(solve(p, 7));
    });
});

describe("checkRoster", () => {
    const small = (): Problem => ({
        ...ward({ people: 2, days: 7, weekday: [1, 0, 0], holidayNeed: [1, 0, 0], offTarget: 2 }),
        maxConsecutive: 3,
    });

    it("人數真的不夠時列出哪天哪班缺幾人", () => {
        const p = ward({ people: 8, days: 7 });
        const grid = solve(p, 1, 20_000);
        const shorts = checkRoster(p, grid).filter(i => i.kind === "short");
        expect(shorts.length).toBeGreaterThan(0);
        for (const issue of shorts) {
            if (issue.kind !== "short") continue;
            expect(issue.have).toBeLessThan(issue.need);
        }
    });

    it("禁止接班、連續上班、應休天數", () => {
        const p = small();
        const grid = [
            [E, D, D, D, D, OFF, OFF],
            [OFF, OFF, OFF, N, E, D, OFF],
        ];
        const issues = checkRoster(p, grid);
        expect(issues).toContainEqual({ kind: "transition", person: 0, day: 1, from: 1, to: 0 });
        expect(issues).toContainEqual({ kind: "streak", person: 0, day: 0, length: 5 });
        expect(issues).toContainEqual({ kind: "transition", person: 1, day: 4, from: 2, to: 1 });
        expect(issues).toContainEqual({ kind: "transition", person: 1, day: 5, from: 1, to: 0 });
        expect(issues).toContainEqual({ kind: "offCount", person: 1, target: 2, actual: 4 });
        expect(issues.filter(i => i.kind === "offCount" && i.person === 0)).toEqual([]);
    });

    it("請假中斷連續上班、跨過請假不算接班、也不算進休假天數", () => {
        const p = small();
        const grid = [
            [N, N, LEAVE, D, D, OFF, OFF],
            [OFF, OFF, D, D, D, LEAVE, OFF],
        ];
        // 第 0 人：N→假→D 不是「大夜接白班」；兩段上班都沒超過 3 天
        // 第 1 人：休 3 天（請假不算），應休 2 天 → 報應休天數
        expect(checkRoster(p, grid).filter(i => i.kind !== "short")).toEqual([{ kind: "offCount", person: 1, target: 2, actual: 3 }]);
    });

    it("跨月：1 日接了上個月底不可接的班、連續上班加上月底的天數", () => {
        const p = small();
        p.prevLast = [N, OFF];
        p.prevStreak = [0, 2];
        const grid = [
            [D, OFF, OFF, D, D, OFF, D],
            [D, D, OFF, D, OFF, OFF, D],
        ];
        const issues = checkRoster(p, grid).filter(i => i.kind !== "short" && i.kind !== "offCount");
        // 第 0 人：上月底大夜、1 日白班；第 1 人：月底 2 天 + 1～2 日 2 天 = 4 天 > 3
        expect(issues).toEqual([
            { kind: "transition", person: 0, day: 0, from: 2, to: 0 },
            { kind: "streak", person: 1, day: 0, length: 4, carried: 2 },
        ]);
    });

    it("排了設定不能上的班", () => {
        const p = small();
        p.allowed[0] = [true, true, false];
        const grid = [
            [N, OFF, D, D, D, OFF, D],
            [D, D, OFF, OFF, OFF, D, OFF],
        ];
        expect(checkRoster(p, grid).filter(i => i.kind === "denied")).toEqual([{ kind: "denied", person: 0, day: 0, shift: 2 }]);
    });

    it("還沒排完的格子不報人力與應休", () => {
        const p = small();
        const grid = [
            [null, D, D, null, null, null, null],
            [null, null, null, null, null, null, null],
        ];
        expect(checkRoster(p, grid)).toEqual([]);
    });
});

describe("第 4 種以後的班", () => {
    it.each([4, 5, 6])("共 %i 種班時，只能上最後一種班的人也休滿應休天數，不會被多排休假", count => {
        const base = ward({ weekday: [3, 2, 1], holidayNeed: [2, 1, 1], offTarget: 10 });
        const last = count - 1;
        const p: Problem = {
            ...base,
            shiftCount: count,
            need: base.need.map((row, d) => [...row, ...new Array(count - 3).fill(base.holiday[d] ? 0 : 1)]),
            allowed: base.allowed.map((_, i) => Array.from({ length: count }, (_, s) => (i < 2 ? s === last : s !== last))),
            forbidden: Array.from({ length: count }, (_, a) => Array.from({ length: count }, (_, b) => base.forbidden[a]?.[b] ?? false)),
        };
        expect(checkRoster(p, solve(p, 1))).toEqual([]);
    });
});
