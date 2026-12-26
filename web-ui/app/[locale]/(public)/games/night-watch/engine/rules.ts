// 數值表：敵人、每晚的出場順序、強化。要調難度改這裡。
import type { Game } from "./game";
import { makeBoss, makeBrute, makeRaider, makeWolf, type Humanoid, type Wolf } from "./models";

export type EnemyKind = "wolf" | "raider" | "thrower" | "brute" | "boss";
export interface EnemyType {
    hp: number; sp: number; dmg: number;
    /** 打牆的傷害 */
    wall: number;
    r: number; h: number; reach: number;
    /** 出手前的預備秒數，玩家靠這段時間閃躲 */
    wind: number;
    rec: number; scrap: number;
    make: () => Humanoid | Wolf;
    heavy?: boolean;
}
export const ENEMIES: Record<EnemyKind, EnemyType> = {
    wolf: { hp: 38, sp: 7.0, dmg: 10, wall: 0, r: 0.5, h: 0.95, reach: 1.9, wind: 0.42, rec: 0.6, scrap: 2, make: () => makeWolf() },
    raider: {
        hp: 68,
        sp: 3.5,
        dmg: 11,
        wall: 14,
        r: 0.45,
        h: 1.75,
        reach: 2.1,
        wind: 0.5,
        rec: 0.7,
        scrap: 3,
        make: () => makeRaider("raider"),
    },
    thrower: {
        hp: 44,
        sp: 2.8,
        dmg: 9,
        wall: 0,
        r: 0.45,
        h: 1.75,
        reach: 15,
        wind: 0.9,
        rec: 2.4,
        scrap: 4,
        make: () => makeRaider("thrower"),
    },
    brute: {
        hp: 330,
        sp: 2.4,
        dmg: 28,
        wall: 52,
        r: 0.95,
        h: 3.1,
        reach: 3.2,
        wind: 0.95,
        rec: 1.3,
        scrap: 12,
        make: () => makeBrute(),
        heavy: true,
    },
    boss: {
        hp: 2000,
        sp: 2.7,
        dmg: 30,
        wall: 90,
        r: 1.5,
        h: 4.8,
        reach: 5,
        wind: 0.95,
        rec: 1.2,
        scrap: 0,
        make: () => makeBoss(),
        heavy: true,
    },
};

// 每晚的敵人：[出現秒數, 種類, 數量, 方位（圈的比例，-1 隨機）]
export const NIGHTS: readonly (readonly [t: number, kind: EnemyKind, count: number, side: number][])[] = [
    [
        [1, "raider", 4, 0],
        [10, "wolf", 3, 0.35],
        [17, "raider", 4, 0.55],
        [26, "thrower", 1, 0.8],
        [28, "raider", 4, 0.8],
        [36, "wolf", 5, -1],
        [44, "raider", 4, 0.2],
    ],
    [
        [1, "wolf", 5, 0.6],
        [6, "raider", 5, 0.1],
        [14, "brute", 1, 0.4],
        [17, "thrower", 2, 0.45],
        [24, "raider", 5, 0.8],
        [30, "wolf", 5, 0.3],
        [38, "brute", 2, 0.9],
        [42, "raider", 6, 0.15],
        [50, "thrower", 2, 0.6],
        [54, "wolf", 5, -1],
    ],
    [
        [1, "raider", 5, 0],
        [4, "raider", 5, 0.5],
        [11, "wolf", 6, 0.25],
        [17, "thrower", 3, 0.75],
        [20, "brute", 2, 0.75],
        [30, "raider", 5, 0.3],
        [40, "boss", 1, 0],
        [54, "wolf", 4, 0.5],
        [68, "raider", 5, 0.3],
        [82, "wolf", 5, 0.8],
        [96, "brute", 1, 0.5],
        [112, "raider", 5, 0.1],
    ],
];

/** 三個白天各幾秒 */
export const DAY_LEN = [28, 34, 34];

export const CARD_IDS = ["axe", "gun", "quick", "wall", "turret", "bomb", "armor", "soup", "ember"] as const;
export type CardId = (typeof CARD_IDS)[number];
/** 天亮後三選一的強化；名稱與說明在翻譯檔 `NightWatch.cards` */
export const CARDS: Record<CardId, (g: Game) => void> = {
    axe: g => {
        g.mod.axe *= 1.4;
    },
    gun: g => {
        g.mod.burn = true;
    },
    quick: g => {
        g.mod.quick *= 1.4;
        g.pl.mag += 2;
        g.pl.ammo = g.pl.mag;
    },
    wall: g => {
        g.mod.wall *= 1.6;
        g.walls.forEach(w => {
            w.max = 100 * g.mod.wall;
            w.hp = w.max;
            w.show();
        });
    },
    turret: g => {
        g.mod.turret *= 1.7;
    },
    bomb: g => {
        g.mod.bomb += 2;
        g.mod.fire *= 1.35;
    },
    armor: g => {
        g.pl.max += 50;
        g.pl.hp = g.pl.max;
    },
    soup: g => {
        g.mod.leech += 4;
    },
    ember: g => {
        g.mod.ember = true;
    },
};
