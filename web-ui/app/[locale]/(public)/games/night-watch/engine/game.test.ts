import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Game } from "./game";
import type { Gfx } from "./gfx";
import { WALL_R } from "./models";
import { CARD_IDS, CARDS } from "./rules";
import type { GameUi } from "./types";

// 規則不靠畫面，給一個空場景就能快轉整局。亂數固定，結果才會每次一樣
const STEP = 1 / 30;
const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
function newGame() {
    const ui = { say: vi.fn(), tip: vi.fn(), banner: vi.fn(), cards: vi.fn() } satisfies GameUi;
    const gfx = { scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera() } as unknown as Gfx;
    return { g: new Game(gfx, ui), ui };
}
const run = (g: Game, seconds: number) => {
    for (let t = 0; t < seconds; t += STEP) g.step(STEP);
};
const alive = (g: Game) => g.en.filter((e) => !e.dead);

/** 會走位、瞄準、修牆的簡單玩家；不求厲害，只求能打完 */
function play(g: Game) {
    const p = g.pl;
    g.keys = {};
    const foes = alive(g).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z)), e = foes[0];
    const face = (x: number, z: number) => { g.cam.yaw = Math.atan2(x - p.x, z - p.z); };
    if (g.phase === "day" || !e) {
        const spot = g.spots.find((s) => !s.t), wall = g.walls.filter((w) => w.hp < w.max * 0.9).sort((a, b) => a.hp - b.hp)[0];
        const [x, z] = spot && p.scrap >= 30 ? [spot.x, spot.z] : wall && p.scrap > 0 ? [Math.sin(wall.a) * 10.6, Math.cos(wall.a) * 10.6] : [0, 3];
        g.keys.KeyE = true;
        face(x, z);
        if (Math.hypot(x - p.x, z - p.z) > 0.5) g.keys.KeyW = true;
        return;
    }
    const d = Math.hypot(e.x - p.x, e.z - p.z);
    face(e.x, e.z);
    if (foes.some((q) => q.tgt === "p" && q.st === "wind" && q.tm < 0.2 && Math.hypot(q.x - p.x, q.z - p.z) < 6) && Math.random() < 0.3) {
        g.keys.Space = g.keys.KeyD = true;
    } else if (d > 3.2 && d < 32 && p.reload <= 0 && p.ammo > 0) {
        g.keys.aim = true;
        g.gfx.cam.position.set(p.x, p.y + 1.6, p.z);
        g.gfx.cam.lookAt(e.x, e.y + e.t.h * 0.6, e.z);
        g.gfx.cam.updateMatrixWorld();
        g.keys.fire = Math.random() < 0.35;
    } else {
        g.keys.fire = d < 3.4;
        g.keys.KeyW = d > 1.8; // 沒子彈就追出去砍，不然丟火瓶的會一直站在牆外
    }
}

beforeEach(() => { vi.spyOn(Math, "random").mockImplementation(seeded(7)); });

describe("荒原守夜", () => {
    it("完全不動會輸，結束後不再繼續扣血", () => {
        const { g, ui } = newGame();
        g.start();
        for (let t = 0; t < 400 && g.phase !== "over"; t += STEP) g.step(STEP);
        expect(g.over).toMatchObject({ win: false, night: 0 });
        expect(ui.say).toHaveBeenCalledWith("start", expect.any(Number));
        run(g, 5);
        expect(g.phase).toBe("over");
    });

    it("一般玩法打得完三個晚上，數值不會壞掉", () => {
        const { g, ui } = newGame();
        g.start();
        for (let t = 0; t < 900 && g.phase !== "over"; t += STEP) {
            if (g.phase === "cards") g.pick(0);
            play(g);
            g.step(STEP);
            const { x, y, z, hp } = g.pl;
            if (![x, y, z, hp, g.fireHp].every(Number.isFinite)) throw new Error(`數值壞掉：${[x, y, z, hp, g.fireHp].join(", ")}`);
        }
        expect(g.over).toMatchObject({ win: true, night: 3 });
        expect(ui.banner.mock.calls.flat()).toEqual(expect.arrayContaining(["day1", "night1", "night2", "night3", "boss"]));
        expect(g.taken).toHaveLength(2);
    });

    it("重新開始會清掉上一局的敵人", () => {
        const { g } = newGame();
        const before = g.scene.children.length;
        g.start();
        g.beginNight();
        run(g, 5);
        expect(alive(g).length).toBeGreaterThan(0);
        g.start();
        expect(g.en).toHaveLength(0);
        expect(g.scene.children).toHaveLength(before);
    });

    it("掠奪者會被牆擋住，牆破了才進得來；狼直接跳過去", () => {
        const { g } = newGame();
        g.start();
        g.beginNight();
        g.spawnQ = [];
        const raider = g.spawn("raider", 0), wolf = g.spawn("wolf", 0.5);
        g.pl.x = 0; g.pl.z = 0;
        let wolfIn = false;
        for (let t = 0; t < 14; t += STEP) {
            g.pl.hp = g.pl.max;
            g.step(STEP);
            wolfIn ||= Math.hypot(wolf.x, wolf.z) < WALL_R - 1;
        }
        const wall = g.walls[g.seg(raider.x, raider.z)];
        expect(wolfIn).toBe(true);
        expect(Math.hypot(raider.x, raider.z)).toBeGreaterThan(WALL_R - 0.5);
        expect(wall.hp).toBeLessThan(wall.max);
        g.damageWall(wall, 9999);
        for (let t = 0; t < 4; t += STEP) { g.pl.hp = g.pl.max; g.step(STEP); }
        expect(Math.hypot(raider.x, raider.z)).toBeLessThan(WALL_R - 0.5);
    });

    it("每張強化都能套用，牆會跟著修滿", () => {
        const { g } = newGame();
        g.start();
        for (const id of CARD_IDS) CARDS[id](g);
        expect(g.pl.max).toBe(170);
        expect(g.pl.mag).toBe(8);
        expect(g.walls.every((w) => w.hp === w.max && w.max === 160)).toBe(true);
    });
});
