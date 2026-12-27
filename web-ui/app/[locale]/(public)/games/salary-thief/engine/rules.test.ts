import { describe, expect, it } from "vitest";
import { DAY, Game, HEAT, KINDS, plan, titleIndex, type Kind } from "./rules";

const DT = 1 / 60;
const run = (g: Game, until: number) => { while (g.t < until && !g.over) g.step(DT); };
const seeds = Array.from({ length: 200 }, (_, i) => i * 7919);

describe("老闆的班表", () => {
    it("同一個 seed 排出同一天", () => {
        expect(plan(42)).toEqual(plan(42));
        expect(plan(42)).not.toEqual(plan(43));
    });
    it("每次現身都有前兆、不重疊、不早於各自的登場時間，第一次一定是開門", () => {
        for (const seed of seeds) {
            const visits = plan(seed);
            expect(visits[0].kind).toBe("door");
            visits.forEach((v, i) => {
                expect(v.tel).toBeGreaterThan(0.5);
                expect(v.t).toBeGreaterThanOrEqual(KINDS[v.kind].from);
                if (i) expect(v.t).toBeGreaterThan(visits[i - 1].end);
                expect(v.danger).toHaveLength(v.kind === "helper" ? 0 : v.kind === "twice" ? 2 : 1);
            });
        }
    });
    it("每一種都有機會遇到", () => {
        const met = new Set<Kind>(seeds.flatMap((s) => plan(s).map((v) => v.kind)));
        expect(met.size).toBe(Object.keys(KINDS).length);
    });
});

describe("一局", () => {
    it("第一次按下才開始計時", () => {
        const g = new Game(1);
        g.step(1);
        expect(g.t).toBe(0);
        g.press();
        g.step(DT);
        expect(g.t).toBeGreaterThan(0);
    });
    it("一直按著會被第一個老闆抓到", () => {
        const g = new Game(1);
        g.press();
        run(g, DAY);
        expect(g.over?.by).toBe(g.plan[0]);
        expect(g.over!.score).toBeGreaterThan(0);
        expect(g.events.at(-1)).toBe("caught");
    });
    it("只碰一下就認真上班：撐到下班", () => {
        const g = new Game(1);
        g.press();
        g.release();
        run(g, DAY + 1);
        expect(g.over).toMatchObject({ by: null, score: 0, close: 0 });
    });
    it("快被看到才放手：加分，再按住接回原本的等級；太早放手就沒有", () => {
        const at = plan(1)[0].danger[0][0];
        const late = new Game(1);
        late.press();
        run(late, at - 0.2);
        const level = late.level;
        expect(level).toBe(Math.floor(at / HEAT));
        late.release();
        run(late, at + 0.05);
        expect(late.events).toContain("close");
        late.press();
        expect(late.level).toBe(level);

        const early = new Game(1);
        early.press();
        run(early, at - 1);
        early.release();
        run(early, at + 0.05);
        expect(early.events).not.toContain("close");
        expect(early.keep).toBe(0);
    });
});

it("分數對到稱號", () => {
    expect([0, 1, 249, 250, 3399, 3400, 99999].map(titleIndex)).toEqual([0, 1, 1, 2, 6, 7, 7]);
});
