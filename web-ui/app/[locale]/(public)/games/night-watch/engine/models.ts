// 角色、營地、荒原的模型。全部由基本幾何體拼成，沒有外部素材。
import * as THREE from "three";
import { part as P, merge, box, cyl, sph, cone, inkMat, MAT, MAT2 } from "./gfx";

const mesh = (parts: THREE.BufferGeometry[], mat = MAT, shadow = true) => {
    const m = new THREE.Mesh(merge(parts), mat);
    if (!shadow) m.layers.set(1);
    return m;
};
/** 會重複產生的小東西共用同一份幾何，不必每次重建 */
const once = (make: () => THREE.BufferGeometry[]) => {
    let geo: THREE.BufferGeometry | undefined;
    return () => (geo ??= merge(make()));
};
const grp = (parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
};
export const rnd = (a = 1, b?: number) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));

export const noise2 = (() => {
    const h = (x: number, y: number) => {
        const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
        return v - Math.floor(v);
    };
    return (x: number, y: number) => {
        const i = Math.floor(x),
            j = Math.floor(y);
        let f = x - i,
            g = y - j;
        f = f * f * (3 - 2 * f);
        g = g * g * (3 - 2 * g);
        return (h(i, j) * (1 - f) + h(i + 1, j) * f) * (1 - g) + (h(i, j + 1) * (1 - f) + h(i + 1, j + 1) * f) * g;
    };
})();
const ss = (a: number, b: number, x: number) => {
    x = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return x * x * (3 - 2 * x);
};
export const height = (x: number, z: number) => {
    const r = Math.hypot(x, z);
    return (noise2(x * 0.045 + 9, z * 0.045) * 3.2 + noise2(x * 0.13, z * 0.13 + 5) * 0.7 - 1.4) * ss(17, 42, r) + ss(70, 150, r) * 9;
};

// ---------- 武器 ----------
const WOOD = "#9a6b42",
    STEEL = "#b9c0c4",
    DARK = "#4a4a52";
const axeParts = () => [
    P(cyl(0.028, 0.034, 0.95, 6), WOOD, { p: [0, 0, 0.3], r: [Math.PI / 2, 0, 0] }),
    P(box(0.05, 0.3, 0.2), STEEL, { p: [0, -0.13, 0.68], j: 0.03 }),
    P(box(0.07, 0.12, 0.13), DARK, { p: [0, 0.03, 0.68] }),
];
const rifleParts = () => [
    P(box(0.07, 0.42, 0.12), WOOD, { p: [0, 0.12, 0], r: [0.12, 0, 0] }),
    P(cyl(0.022, 0.026, 0.95, 6), DARK, { p: [0, -0.55, 0.03] }),
    P(box(0.06, 0.35, 0.08), WOOD, { p: [0, -0.3, 0] }),
    P(cyl(0.03, 0.03, 0.26, 6), STEEL, { p: [0, -0.2, 0.09] }),
];

// ---------- 人形骨架 ----------
type Parts = THREE.BufferGeometry[];
type Rgb = readonly [number, number, number];
interface HumanoidSpec {
    body: Parts; head: Parts; skin: string; c1: string; c2: string; p1: string; p2: string; boot: string;
    scale?: number; w?: number; arm?: number; leg?: number;
}
export type Humanoid = ReturnType<typeof humanoid>;
export type Wolf = ReturnType<typeof makeWolf>;
export type PlayerModel = ReturnType<typeof makePlayer>;
export type Wall = ReturnType<typeof makeWall> & { hp: number; max: number; flash: number; show: () => void };
export type Turret = ReturnType<typeof makeTurret>;
function humanoid(o: HumanoidSpec) {
    const mat = inkMat(),
        root = new THREE.Group(),
        s = o.scale ?? 1,
        inner = grp(root);
    inner.scale.setScalar(s);
    const hips = grp(inner, 0, 0.92, 0),
        body = grp(hips),
        head = grp(body, 0, 0.66, 0.02);
    const add = (g: THREE.Object3D, parts: THREE.BufferGeometry[]) => {
        const m = mesh(parts, mat);
        g.add(m);
        return m;
    };
    add(body, o.body);
    add(head, o.head);
    const limb = (parent: THREE.Object3D, x: number, y: number, len: number, w: number, c1: string, c2: string, foot?: string) => {
        const a = grp(parent, x, y, 0),
            b = grp(a, 0, -len, 0);
        add(a, [P(cyl(w, w * 0.85, len, 7), c1, { p: [0, -len / 2, 0] }), P(sph(w * 1.08, 7, 5), c1)]);
        add(b, [
            P(cyl(w * 0.85, w * 0.7, len, 7), c2, { p: [0, -len / 2, 0] }),
            foot ? P(box(w * 1.9, 0.13, 0.3), foot, { p: [0, -len, 0.06] }) : P(sph(w * 0.95, 7, 5), o.skin, { p: [0, -len - 0.02, 0] }),
        ]);
        return [a, b];
    };
    const W = o.w ?? 0.27,
        aw = o.arm ?? 0.075;
    const [armR, foreR] = limb(body, -W - 0.05, 0.5, 0.29, aw, o.c1, o.c2),
        [armL, foreL] = limb(body, W + 0.05, 0.5, 0.29, aw, o.c1, o.c2);
    const [legR, shinR] = limb(hips, -0.12 * (W / 0.27), 0, 0.42, o.leg ?? 0.095, o.p1, o.p2, o.boot),
        [legL, shinL] = limb(hips, 0.12 * (W / 0.27), 0, 0.42, o.leg ?? 0.095, o.p1, o.p2, o.boot);
    const handR = grp(foreR, 0, -0.3, 0),
        handL = grp(foreL, 0, -0.3, 0);
    return { root, inner, hips, body, head, armR, foreR, armL, foreL, legR, shinR, legL, shinL, handR, handL, mat, add, wolf: false as const, torch: false, bottle: null as THREE.Mesh | null };
}

export function makePlayer() {
    const COAT = "#c98f4e",
        RED = "#c8402f",
        H = "#7a4f30";
    const m = humanoid({
        skin: "#e8b98d",
        c1: COAT,
        c2: COAT,
        p1: "#5d6470",
        p2: "#4c4038",
        boot: "#3b2f2a",
        body: [
            P(cyl(0.25, 0.3, 0.66, 9), COAT, { p: [0, 0.27, 0], s: [1.08, 1, 0.78] }),
            P(cyl(0.3, 0.37, 0.3, 9), COAT, { p: [0, -0.16, 0], s: [1.05, 1, 0.8] }),
            P(cyl(0.31, 0.31, 0.08, 9), H, { p: [0, 0.0, 0], s: [1.08, 1, 0.82] }),
            P(cyl(0.19, 0.27, 0.17, 10), RED, { p: [0, 0.6, 0] }),
            P(box(0.36, 0.42, 0.17), "#7d7a4c", { p: [0, 0.3, -0.29], j: 0.04 }),
            P(cyl(0.09, 0.09, 0.42, 8), "#a89a72", { p: [0, 0.56, -0.29], r: [0, 0, Math.PI / 2] }),
        ],
        head: [
            P(sph(0.165, 12, 9), "#e8b98d", { p: [0, 0.14, 0] }),
            P(cyl(0.29, 0.31, 0.035, 12), H, { p: [0, 0.23, 0], r: [-0.08, 0, 0] }),
            P(cyl(0.14, 0.18, 0.17, 10), H, { p: [0, 0.31, 0] }),
            P(cyl(0.183, 0.183, 0.045, 10), RED, { p: [0, 0.255, 0] }),
            P(box(0.03, 0.05, 0.02), "#2c2320", { p: [0.06, 0.13, 0.155] }),
            P(box(0.03, 0.05, 0.02), "#2c2320", { p: [-0.06, 0.13, 0.155] }),
        ],
    });
    const axe = m.add(m.handR, axeParts()),
        rifle = m.add(m.handR, rifleParts()),
        back = m.add(m.body, rifleParts());
    rifle.visible = false;
    back.position.set(0.1, 0.35, -0.42);
    back.rotation.set(0, 0, 0.5);
    // 圍巾尾巴：用世界座標跟著跑，所以不掛在身體底下
    const scarf: THREE.Mesh[] = [],
        scarfG = new THREE.Group();
    for (let i = 0; i < 6; i++) {
        const q = mesh([P(box(0.17 - i * 0.012, 0.035, 0.2), RED)], m.mat);
        scarfG.add(q);
        scarf.push(q);
    }
    const lan = grp(m.hips, 0.34, -0.1, 0.08);
    m.add(lan, [
        P(cyl(0.05, 0.06, 0.14, 6), "#ffc65c", { em: 1 }),
        P(cyl(0.07, 0.07, 0.03, 6), DARK, { p: [0, 0.08, 0] }),
        P(cyl(0.07, 0.07, 0.03, 6), DARK, { p: [0, -0.08, 0] }),
    ]);
    return { ...m, axe, rifle, back, scarf, scarfG, scarfP: [] as THREE.Vector3[] };
}

const EYE = "#ff7a2e";
export function makeRaider(kind: "raider" | "thrower") {
    const T = kind === "thrower";
    const C = T ? "#8a6f9c" : ["#4f7f86", "#5a7a9c", "#6d7f5c"][Math.floor(rnd(3))],
        D = "#3f4650";
    const m = humanoid({
        skin: "#a9a190",
        c1: C,
        c2: "#7d776a",
        p1: D,
        p2: D,
        boot: "#33302f",
        scale: rnd(0.96, 1.08),
        body: [
            P(cyl(0.27, 0.27, 0.64, 7), C, { p: [0, 0.27, 0], s: [1.05, 1, 0.75], j: 0.03 }),
            P(box(0.62, 0.09, 0.44), "#54433a", { p: [0, 0.0, 0] }),
            P(cone(0.12, 0.22, 5), "#b9b3a2", { p: [-0.32, 0.6, 0], r: [0, 0, 0.7] }),
            P(box(0.3, 0.13, 0.3), D, { p: [-0.29, 0.52, 0], r: [0, 0, 0.3] }),
            P(cyl(0.2, 0.26, 0.14, 8), "#8d8574", { p: [0, 0.58, 0] }),
        ],
        head: T
            ? [
                  P(sph(0.17, 10, 8), "#6b5a78", { p: [0, 0.14, 0] }),
                  P(cone(0.2, 0.34, 8), C, { p: [0, 0.3, -0.03], r: [-0.25, 0, 0] }),
                  P(cyl(0.07, 0.08, 0.12, 8), D, { p: [0, 0.07, 0.17], r: [1.5, 0, 0] }),
                  P(sph(0.04, 6, 5), EYE, { p: [0.07, 0.16, 0.14], em: 1 }),
                  P(sph(0.04, 6, 5), EYE, { p: [-0.07, 0.16, 0.14], em: 1 }),
              ]
            : [
                  P(box(0.3, 0.32, 0.3), "#8f8a7c", { p: [0, 0.14, 0], j: 0.04 }),
                  P(box(0.25, 0.055, 0.03), "#2b2b30", { p: [0, 0.17, 0.155] }),
                  P(box(0.05, 0.035, 0.03), EYE, { p: [0.06, 0.17, 0.168], em: 1 }),
                  P(box(0.05, 0.035, 0.03), EYE, { p: [-0.06, 0.17, 0.168], em: 1 }),
                  P(cone(0.05, 0.26, 5), "#c0563c", { p: [0, 0.4, 0] }),
                  P(cone(0.045, 0.2, 5), "#c0563c", { p: [0, 0.37, -0.1], r: [-0.4, 0, 0] }),
              ],
    });
    if (T) {
        m.bottle = m.add(m.handR, [
            P(cyl(0.05, 0.06, 0.2, 7), "#7f9b6a", { p: [0, 0, 0.06] }),
            P(sph(0.05, 6, 5), "#ffb347", { p: [0, 0.15, 0.06], em: 1 }),
        ]);
    } else
        m.add(m.handR, [
            P(cyl(0.03, 0.035, 0.85, 6), WOOD, { p: [0, 0, 0.3], r: [Math.PI / 2, 0, 0] }),
            P(box(0.04, 0.22, 0.42), STEEL, { p: [0, -0.06, 0.62], j: 0.07 }),
        ]);
    return m;
}
export function addTorch(m: Humanoid) {
    m.add(m.handL, [
        P(cyl(0.03, 0.03, 0.7, 6), WOOD, { p: [0, 0, 0.18], r: [Math.PI / 2, 0, 0] }),
        P(cone(0.09, 0.3, 6), "#ff9a3c", { p: [0, 0, 0.62], r: [Math.PI / 2, 0, 0], em: 1 }),
    ]);
    m.torch = true;
}
export function makeBrute() {
    const C = "#7b5e57",
        M = "#8b9296";
    const m = humanoid({
        scale: 1.75,
        w: 0.4,
        arm: 0.12,
        leg: 0.13,
        skin: "#a48a78",
        c1: "#a48a78",
        c2: M,
        p1: "#4b4a50",
        p2: "#4b4a50",
        boot: "#2f2b2b",
        body: [
            P(sph(0.44, 11, 8), C, { p: [0, 0.22, 0.02], s: [1.05, 1, 0.85] }),
            P(box(0.62, 0.42, 0.12), M, { p: [0, 0.32, 0.34], j: 0.06 }),
            P(box(0.9, 0.12, 0.6), "#3d3532", { p: [0, -0.1, 0] }),
            P(sph(0.21, 9, 6), M, { p: [-0.46, 0.55, 0] }),
            P(sph(0.21, 9, 6), M, { p: [0.46, 0.55, 0] }),
            P(cone(0.07, 0.25, 5), "#d8cfb8", { p: [-0.55, 0.76, 0], r: [0, 0, 0.4] }),
            P(cone(0.07, 0.25, 5), "#d8cfb8", { p: [0.55, 0.76, 0], r: [0, 0, -0.4] }),
        ],
        head: [
            P(cyl(0.16, 0.19, 0.3, 8), M, { p: [0, 0.1, 0.05] }),
            P(box(0.24, 0.04, 0.03), EYE, { p: [0, 0.13, 0.22], em: 1 }),
            P(box(0.04, 0.3, 0.05), "#5b6064", { p: [0, 0.1, 0.23] }),
        ],
    });
    m.add(m.handR, [
        P(cyl(0.05, 0.05, 1.1, 7), WOOD, { p: [0, 0, 0.35], r: [Math.PI / 2, 0, 0] }),
        P(box(0.34, 0.34, 0.46), "#8d8a84", { p: [0, 0, 0.92], j: 0.08 }),
    ]);
    return m;
}
export function makeBoss() {
    const R = "#a8492f",
        M = "#7d868c",
        Y = "#d2a23c";
    const m = humanoid({
        scale: 2.7,
        w: 0.46,
        arm: 0.13,
        leg: 0.15,
        skin: M,
        c1: M,
        c2: R,
        p1: "#4a4e55",
        p2: M,
        boot: "#33343a",
        body: [
            P(box(0.92, 0.72, 0.6), R, { p: [0, 0.27, 0], j: 0.07 }),
            P(box(0.98, 0.1, 0.66), "#3b3c42", { p: [0, -0.08, 0] }),
            P(cyl(0.21, 0.21, 0.1, 12), "#3b3c42", { p: [0, 0.28, 0.31], r: [Math.PI / 2, 0, 0] }),
            P(cyl(0.15, 0.15, 0.14, 12), "#ffb03a", { p: [0, 0.28, 0.32], r: [Math.PI / 2, 0, 0], em: 1 }),
            P(box(0.3, 0.09, 0.02), Y, { p: [-0.28, 0.54, 0.32] }),
            P(box(0.3, 0.09, 0.02), Y, { p: [0.28, 0.54, 0.32] }),
            P(cyl(0.08, 0.09, 0.6, 8), "#4b4d52", { p: [-0.26, 0.8, -0.24], r: [-0.2, 0, 0.1] }),
            P(cyl(0.08, 0.09, 0.45, 8), "#4b4d52", { p: [0.26, 0.74, -0.24], r: [-0.2, 0, -0.1] }),
            P(box(0.38, 0.22, 0.46), M, { p: [-0.58, 0.6, 0], r: [0, 0, 0.25], j: 0.05 }),
            P(box(0.38, 0.22, 0.46), M, { p: [0.58, 0.6, 0], r: [0, 0, -0.25], j: 0.05 }),
        ],
        head: [
            P(cyl(0.17, 0.2, 0.26, 8), M, { p: [0, 0.1, 0.06] }),
            P(sph(0.055, 7, 5), EYE, { p: [0.08, 0.13, 0.24], em: 1 }),
            P(sph(0.055, 7, 5), EYE, { p: [-0.08, 0.13, 0.24], em: 1 }),
            ...[-2, -1, 0, 1, 2].map(i =>
                P(cone(0.05, 0.24, 4), Y, { p: [i * 0.075, 0.32 - Math.abs(i) * 0.02, 0.06], r: [0, 0, -i * 0.2] }),
            ),
            P(cyl(0.2, 0.19, 0.06, 10), Y, { p: [0, 0.22, 0.06] }),
        ],
    });
    m.add(m.handR, [
        P(cyl(0.045, 0.045, 1.2, 7), "#4b4d52", { p: [0, 0, 0.4], r: [Math.PI / 2, 0, 0] }),
        P(cyl(0.3, 0.3, 0.12, 12), STEEL, { p: [0, 0, 1.0], r: [0, 0, Math.PI / 2] }),
        P(cyl(0.12, 0.12, 0.16, 8), DARK, { p: [0, 0, 1.0], r: [0, 0, Math.PI / 2] }),
        P(box(0.05, 0.72, 0.14), STEEL, { p: [0, 0, 1.0] }),
        P(box(0.05, 0.14, 0.72), STEEL, { p: [0, 0, 1.0] }),
    ]);
    return m;
}
export function makeWolf() {
    const C = ["#56607a", "#6a6474", "#4d5866"][Math.floor(rnd(3))],
        mat = inkMat(),
        root = new THREE.Group(),
        inner = grp(root, 0, 0.62, 0),
        s = rnd(0.95, 1.15);
    root.scale.setScalar(s);
    const add = (g: THREE.Object3D, p: THREE.BufferGeometry[]) => {
        const m = mesh(p, mat);
        g.add(m);
        return m;
    };
    add(inner, [
        P(cyl(0.2, 0.26, 0.55, 7), C, { p: [0, 0.03, 0.22], r: [Math.PI / 2, 0, 0] }),
        P(cyl(0.17, 0.2, 0.5, 7), C, { p: [0, 0, -0.25], r: [Math.PI / 2, 0, 0] }),
        ...[0, 1, 2, 3, 4].map(i => P(cone(0.07, 0.24, 4), "#353a48", { p: [0, 0.27, 0.4 - i * 0.2], r: [-0.6, 0, 0] })),
    ]);
    const head = grp(inner, 0, 0.14, 0.52),
        jaw = grp(head, 0, -0.05, 0.12);
    add(head, [
        P(box(0.25, 0.23, 0.27), C, { p: [0, 0.03, 0.06], j: 0.05 }),
        P(box(0.14, 0.11, 0.26), C, { p: [0, 0.01, 0.28] }),
        P(cone(0.06, 0.18, 4), C, { p: [0.09, 0.2, -0.02] }),
        P(cone(0.06, 0.18, 4), C, { p: [-0.09, 0.2, -0.02] }),
        P(box(0.05, 0.035, 0.03), EYE, { p: [0.075, 0.08, 0.2], em: 1 }),
        P(box(0.05, 0.035, 0.03), EYE, { p: [-0.075, 0.08, 0.2], em: 1 }),
    ]);
    add(jaw, [
        P(box(0.12, 0.05, 0.25), "#8c4a48", { p: [0, -0.04, 0.14] }),
        P(cone(0.02, 0.07, 4), "#f0ead8", { p: [0.04, 0.0, 0.24] }),
        P(cone(0.02, 0.07, 4), "#f0ead8", { p: [-0.04, 0.0, 0.24] }),
    ]);
    const tail = grp(inner, 0, 0.06, -0.48);
    add(tail, [P(cone(0.08, 0.55, 5), C, { p: [0, 0, -0.25], r: [-Math.PI / 2, 0, 0] })]);
    const legs = [
        [0.13, 0.38],
        [-0.13, 0.38],
        [0.12, -0.38],
        [-0.12, -0.38],
    ].map(([x, z]) => {
        const a = grp(inner, x, -0.08, z),
            b = grp(a, 0, -0.27, 0);
        add(a, [P(cyl(0.075, 0.05, 0.3, 6), C, { p: [0, -0.13, 0] })]);
        add(b, [P(cyl(0.045, 0.035, 0.28, 6), C, { p: [0, -0.13, 0] }), P(box(0.09, 0.05, 0.13), "#353a48", { p: [0, -0.26, 0.03] })]);
        return [a, b];
    });
    return { root, inner, head, jaw, tail, legs, mat, wolf: true as const, body: inner };
}

// ---------- 營地 ----------
export const WALL_R = 12,
    WALL_N = 12;
export function makeWall(i: number) {
    const a = ((i + 0.5) / WALL_N) * Math.PI * 2,
        L = 2 * WALL_R * Math.sin(Math.PI / WALL_N),
        g = new THREE.Group(),
        mat = inkMat();
    g.position.set(Math.sin(a) * WALL_R * 0.985, 0, Math.cos(a) * WALL_R * 0.985);
    g.rotation.y = a;
    const pcs = [],
        cols = ["#a77b4f", "#8f6a48", "#b58a5c", "#7e6350"],
        n = 9;
    for (let k = 0; k < n; k++) {
        const h = rnd(1.35, 1.95),
            q = new THREE.Mesh(
                merge([
                    P(box((L / n) * 0.93, h, 0.12), cols[Math.floor(rnd(4))], { p: [0, h / 2 - 0.1, 0], j: 0.07 }),
                    P(cone((L / n) * 0.48, 0.26, 4), cols[1], { p: [0, h, 0], r: [0, Math.PI / 4, 0], s: [1, 1, 0.3] }),
                ]),
                mat,
            );
        q.position.x = ((k - (n - 1) / 2) * L) / n;
        q.rotation.set(rnd(-0.05, 0.05), 0, rnd(-0.05, 0.05));
        g.add(q);
        pcs.push(q);
    }
    const rail = new THREE.Mesh(
        merge([
            P(box(L, 0.13, 0.09), "#6e5340", { p: [0, 0.5, -0.12], r: [0, 0, 0.02], j: 0.04 }),
            P(box(L, 0.13, 0.09), "#6e5340", { p: [0, 1.1, -0.12], r: [0, 0, -0.03], j: 0.04 }),
        ]),
        mat,
    );
    g.add(rail);
    const post = new THREE.Mesh(merge([P(cyl(0.13, 0.16, 2.3, 7), "#5f4937", { p: [-L / 2, 1.0, 0], j: 0.04 })]), MAT);
    g.add(post);
    return { g, a, pcs, rail, mat, order: pcs.map((_, k) => k).sort(() => rnd() - 0.5) };
}
export function makeTurret() {
    const root = new THREE.Group();
    root.add(
        mesh([
            P(cyl(0.09, 0.11, 1.0, 6), WOOD, { p: [0.28, 0.45, 0.2], r: [-0.3, 0, 0.3] }),
            P(cyl(0.09, 0.11, 1.0, 6), WOOD, { p: [-0.28, 0.45, 0.2], r: [-0.3, 0, -0.3] }),
            P(cyl(0.09, 0.11, 1.0, 6), WOOD, { p: [0, 0.45, -0.3], r: [0.4, 0, 0] }),
            P(cyl(0.2, 0.2, 0.12, 9), DARK, { p: [0, 0.95, 0] }),
        ]),
    );
    const top = grp(root, 0, 1.12, 0);
    top.add(
        mesh([
            P(box(0.17, 0.15, 1.3), "#8f6a48", { p: [0, 0, 0.1] }),
            P(box(0.7, 0.09, 0.11), WOOD, { p: [0.33, 0.02, 0.6], r: [0, 0.35, 0] }),
            P(box(0.7, 0.09, 0.11), WOOD, { p: [-0.33, 0.02, 0.6], r: [0, -0.35, 0] }),
            P(cyl(0.012, 0.012, 0.95, 4), "#e8dcc0", { p: [0.33, 0.05, 0.25], r: [Math.PI / 2, 0, -0.72] }),
            P(cyl(0.012, 0.012, 0.95, 4), "#e8dcc0", { p: [-0.33, 0.05, 0.25], r: [Math.PI / 2, 0, 0.72] }),
        ]),
    );
    const bolt = mesh([
        P(cyl(0.025, 0.025, 1.0, 5), "#d9c7a0", { p: [0, 0.12, 0.35], r: [Math.PI / 2, 0, 0] }),
        P(cone(0.06, 0.18, 5), STEEL, { p: [0, 0.12, 0.92], r: [Math.PI / 2, 0, 0] }),
    ]);
    top.add(bolt);
    return { root, top, bolt };
}
export const makeSpot = () =>
    mesh([
        ...[0, 1, 2, 3, 4, 5, 6, 7].map(i =>
            P(box(0.42, 0.05, 0.1), "#d2a23c", {
                p: [Math.sin((i * Math.PI) / 4) * 0.8, 0.04, Math.cos((i * Math.PI) / 4) * 0.8],
                r: [0, (i * Math.PI) / 4, 0],
            }),
        ),
        P(box(0.5, 0.3, 0.4), "#9a6b42", { p: [0, 0.15, 0], j: 0.05 }),
        P(cyl(0.05, 0.05, 1.1, 6), WOOD, { p: [0.1, 0.38, 0.05], r: [0.2, 0.4, 1.45] }),
    ]);
const boltGeo = once(() => [
        P(cyl(0.03, 0.03, 1.0, 5), "#d9c7a0", { r: [Math.PI / 2, 0, 0] }),
        P(cone(0.07, 0.2, 5), STEEL, { p: [0, 0, 0.55], r: [Math.PI / 2, 0, 0] }),
    ]);
export const makeBolt = () => new THREE.Mesh(boltGeo(), MAT);
const bottleGeo = once(() => [P(cyl(0.06, 0.08, 0.26, 7), "#7f9b6a"), P(sph(0.09, 7, 5), "#ffb347", { p: [0, 0.2, 0], em: 1 })]);
export const makeBottle = () => new THREE.Mesh(bottleGeo(), MAT);
const scrapGeo = once(() => [
        P(cyl(0.15, 0.15, 0.06, 8), "#e0b13e", { r: [Math.PI / 2, 0, 0] }),
        P(cyl(0.06, 0.06, 0.08, 8), "#6d5520", { r: [Math.PI / 2, 0, 0] }),
        P(box(0.07, 0.4, 0.05), "#e0b13e"),
        P(box(0.4, 0.07, 0.05), "#e0b13e"),
    ]);
export const makeScrap = () => new THREE.Mesh(scrapGeo(), MAT);
const FLAMES: readonly (readonly [color: string, x: number, z: number, r: number, h: number])[] = [
        ["#f0642a", 0, 0, 0.36, 1.25],
        ["#f0642a", 0.24, 0.1, 0.22, 0.8],
        ["#f0642a", -0.2, -0.14, 0.24, 0.85],
        ["#ffc24a", 0.02, 0.05, 0.22, 0.75],
        ["#fff0b8", 0.0, 0.08, 0.12, 0.4],
    ];
const flameGeo = FLAMES.map(([c, , , r, h]) => once(() => [P(cone(r, h, 7), c, { p: [0, h / 2, 0], em: 1 }), P(sph(r * 0.98, 8, 5), c, { p: [0, 0.03, 0], s: [1, 0.6, 1], em: 1 })]));
export function makeFlame(s = 1) {
    const g = new THREE.Group(),
        fl: THREE.Mesh[] = [];
    g.scale.setScalar(s);
    FLAMES.forEach(([, x, z], i) => {
        const m = new THREE.Mesh(flameGeo[i](), MAT);
        m.layers.set(1);
        m.position.set(x, 0, z);
        g.add(m);
        fl.push(m);
    });
    const tick = (t: number, k = 1) => {
        const q = Math.floor(t * 11);
        fl.forEach((m, i) => {
            const n = Math.sin(q * 7.3 + i * 13.1) * 0.5 + 0.5;
            m.scale.set(0.85 + n * 0.25, (0.7 + n * 0.6) * k, 0.85 + n * 0.25);
            m.rotation.z = Math.sin(q * 3.1 + i * 5) * 0.12;
        });
    };
    return Object.assign(g, { tick });
}
export function makeSlash() {
    // 揮砍弧線
    const g = new THREE.RingGeometry(1.25, 2.35, 18, 1, 0, 2.3),
        a = g.attributes.position;
    for (let i = 0; i <= 18; i++) {
        const k = Math.sin((i / 18) * Math.PI) ** 0.6,
            r = 2.35 - 0.95 * k,
            t = (i / 18) * 2.3;
        a.setXYZ(i, Math.cos(t) * r, Math.sin(t) * r, 0);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(P(g, "#fff6dc", { em: 1 }), MAT2);
    m.layers.set(1);
    m.visible = false;
    return Object.assign(m, { t: 0, combo: 0 });
}

const tree = (x: number, z: number, s: number) => {
    const y = height(x, z),
        B = "#6b5546",
        out: Parts = [],
        br = (p: THREE.Vector3, r: number[], len: number, w: number, d: number) => {
            const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(r[0], r[1], r[2])),
                dir = new THREE.Vector3(0, 1, 0).applyMatrix4(m),
                c = p.clone().addScaledVector(dir, len / 2),
                e = p.clone().addScaledVector(dir, len * 0.95);
            out.push(P(cyl(w * 0.6, w, len, 6), B, { p: c.toArray(), r }));
            if (d > 0)
                for (let i = 0; i < 2 + (d > 1 ? 1 : 0); i++)
                    br(e, [r[0] + rnd(-0.9, 0.9), 0, r[2] + rnd(-0.9, 0.9)], len * rnd(0.55, 0.75), w * 0.58, d - 1);
        };
    br(new THREE.Vector3(x, y - 0.2, z), [rnd(-0.12, 0.12), 0, rnd(-0.12, 0.12)], 2.3 * s, 0.24 * s, 2);
    return out;
};
const rock = (x: number, z: number, s: number) =>
    P(new THREE.IcosahedronGeometry(s, 1), ["#a89b86", "#b8a98c", "#938a80"][Math.floor(rnd(3))], {
        p: [x, height(x, z) + s * 0.2, z],
        r: [rnd(6), rnd(6), 0],
        s: [1.2, 0.8, 1],
        j: s * 0.35,
    });

export function buildWorld(scene: THREE.Scene) {
    const obs: { x: number; z: number; r: number; h: number }[] = []; // 擋路的圓形障礙 {x,z,r,h}
    // 地形
    const N = 150,
        SZ = 340,
        g = new THREE.PlaneGeometry(SZ, SZ, N, N);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        let x = p.getX(i),
            z = p.getZ(i);
        const k = Math.hypot(x, z) / 170;
        x *= 0.35 + 0.65 * k;
        z *= 0.35 + 0.65 * k;
        p.setXYZ(i, x, height(x, z), z);
    }
    g.computeVertexNormals();
    const c = new Float32Array(p.count * 4),
        A = new THREE.Color("#dcb97e").convertLinearToSRGB(),
        B = new THREE.Color("#c99a62").convertLinearToSRGB(),
        D = new THREE.Color("#b08a5e").convertLinearToSRGB(),
        t = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
            z = p.getZ(i),
            r = Math.hypot(x, z);
        t.copy(A).lerp(B, ss(0.35, 0.65, noise2(x * 0.09 + 3, z * 0.09)));
        t.lerp(D, ss(14, 9, r) * 0.7);
        c.set([t.r, t.g, t.b, 0], i * 4);
    }
    g.setAttribute("aCol", new THREE.BufferAttribute(c, 4));
    const ground = new THREE.Mesh(g, inkMat({ flat: true }));
    ground.layers.set(1);
    scene.add(ground);
    // 草叢、碎石（實例化）
    const tuft = merge(
        [0, 1, 2, 3, 4].map(i =>
            P(cone(0.03, 0.55, 3), "#a08a4c", {
                p: [Math.sin(i * 1.3) * 0.09, 0.22, Math.cos(i * 1.3) * 0.09],
                r: [Math.cos(i * 1.3) * 0.4, 0, -Math.sin(i * 1.3) * 0.4],
            }),
        ),
    );
    const inst = (geo: THREE.BufferGeometry, n: number, f: (o: THREE.Object3D) => void, sh?: boolean) => {
        const m = new THREE.InstancedMesh(geo, MAT, n),
            o = new THREE.Object3D();
        for (let i = 0; i < n; i++) {
            f(o);
            o.updateMatrix();
            m.setMatrixAt(i, o.matrix);
        }
        m.frustumCulled = false;
        if (!sh) m.layers.set(1);
        scene.add(m);
    };
    const far = (a: number, b: number) => {
        const an = rnd(6.283),
            r = a + (b - a) * Math.sqrt(rnd());
        return [Math.sin(an) * r, Math.cos(an) * r];
    };
    inst(tuft, 420, o => {
        const [x, z] = far(14, 75);
        o.position.set(x, height(x, z) - 0.03, z);
        o.rotation.y = rnd(6);
        o.scale.setScalar(rnd(0.7, 1.6));
    });
    inst(P(new THREE.DodecahedronGeometry(0.16), "#a3937c", { j: 0.05 }), 200, o => {
        const [x, z] = far(4, 60);
        o.position.set(x, height(x, z), z);
        o.rotation.set(rnd(6), rnd(6), 0);
        o.scale.setScalar(rnd(0.4, 1.7));
    });
    // 樹、石、遠山
    const big = [],
        place = (n: number, a: number, b: number, f: (x: number, z: number) => number, r: number, h: number) => {
            for (let i = 0, k = 0; i < n && k < 400; k++) {
                const [x, z] = far(a, b);
                if (obs.some(o => Math.hypot(o.x - x, o.z - z) < o.r + r + 2.5)) continue;
                const s = f(x, z);
                obs.push({ x, z, r: r * s, h: h * s });
                i++;
            }
        };
    obs.push({ x: 25, z: 17, r: 2.4, h: 1.6 }, { x: -27, z: 24, r: 2.6, h: 8 });
    place(
        22,
        20,
        62,
        (x, z) => {
            const s = rnd(0.9, 1.7);
            big.push(...tree(x, z, s));
            return s;
        },
        0.35,
        3,
    );
    place(
        26,
        19,
        62,
        (x, z) => {
            const s = rnd(0.6, 2.1);
            big.push(rock(x, z, s));
            return s;
        },
        0.95,
        0.9,
    );
    for (let i = 0; i < 16; i++) {
        const a = (i / 16) * 6.283 + rnd(-0.12, 0.12),
            r = rnd(125, 160),
            w = rnd(12, 26),
            h = rnd(20, 48);
        big.push(
            P(cyl(w * 0.72, w, h, 9), i % 3 ? "#c48a5e" : "#b5765a", { p: [Math.sin(a) * r, h / 2 + 2, Math.cos(a) * r], j: 3.5 }),
            P(cyl(w * 0.76, w * 0.74, h * 0.13, 9), "#a9654c", { p: [Math.sin(a) * r, h * 0.8 + 2, Math.cos(a) * r], j: 1.5 }),
        );
    }
    // 報廢車
    {
        const y = height(25, 17),
            at = (dx: number, dy: number, dz: number) => [25 + dx, y + dy, 17 + dz],
            K = "#7fa09a";
        big.push(
            P(box(4.2, 0.75, 1.9), K, { p: at(0, 0.65, 0), r: [0, 0, 0.08], j: 0.12 }),
            P(box(2.1, 0.75, 1.65), K, { p: at(-0.2, 1.35, 0), r: [0, 0, 0.08], j: 0.18 }),
            P(box(1.85, 0.5, 1.7), "#4a5054", { p: at(-0.2, 1.36, 0), r: [0, 0, 0.08] }),
            ...[
                [1.35, 1],
                [-1.35, 1],
                [1.35, -1],
                [-1.35, -1],
            ].map(([a, b]) => P(cyl(0.42, 0.42, 0.25, 11), "#3a3634", { p: at(a, 0.35, b * 0.95), r: [Math.PI / 2, 0, 0] })),
        );
    }
    // 水塔
    {
        const y = height(-27, 24),
            at = (dx: number, dy: number, dz: number) => [-27 + dx, y + dy, 24 + dz];
        big.push(
            ...[
                [1, 1],
                [1, -1],
                [-1, 1],
                [-1, -1],
            ].map(([a, b]) => P(cyl(0.13, 0.16, 6.4, 6), "#6e5340", { p: at(a * 1.5, 3, b * 1.5), r: [b * -0.06, 0, a * 0.06] })),
            P(cyl(1.9, 1.9, 2.8, 14), "#a86f52", { p: at(0, 7.3, 0) }),
            P(cone(2.2, 1.2, 14), "#7c5546", { p: at(0, 9.3, 0) }),
            P(cyl(1.96, 1.96, 0.15, 14), "#4b4038", { p: at(0, 6.6, 0) }),
            P(cyl(1.96, 1.96, 0.15, 14), "#4b4038", { p: at(0, 8.0, 0) }),
            P(box(3.6, 0.1, 0.1), "#6e5340", { p: at(0, 3, 1.55), r: [0, 0, 0.7] }),
            P(box(3.6, 0.1, 0.1), "#6e5340", { p: at(0, 3, -1.55), r: [0, 0, -0.7] }),
        );
    }
    // 營地內：帳篷、木箱、柴堆、晾衣繩、旗杆
    const tent = (x: number, z: number, a: number, c: string) => {
        const q = new THREE.Matrix4().makeRotationY(a).setPosition(x, 0, z),
            sh = new THREE.CylinderGeometry(1.75, 1.75, 3.1, 3, 1);
        sh.rotateX(Math.PI / 2);
        sh.rotateZ(Math.PI);
        const pp = [
            P(sh, c, { p: [0, 0.72, 0], s: [1, 0.95, 1], j: 0.06 }),
            P(box(0.7, 1.15, 0.04), "#4c3f38", { p: [0, 0.5, 1.57] }),
            P(cyl(0.04, 0.04, 2.6, 5), WOOD, { p: [0, 1.25, 1.62] }),
        ];
        pp.forEach(m => m.applyMatrix4(q));
        big.push(...pp);
        obs.push({ x, z, r: 1.55, h: 2 });
    };
    tent(-5.6, -4.6, 0.85, "#d8c39a");
    tent(5.9, -4.4, -0.9, "#8fa394");
    tent(0.4, -7.4, 0, "#c98f6a");
    const crate = (x: number, z: number, s: number, y = 0) => {
        big.push(P(box(s, s, s), "#b58a5c", { p: [x, y + s / 2, z], r: [0, rnd(3), 0], j: 0.05 }));
    };
    crate(-6.8, 3.2, 0.9);
    crate(-6.1, 4.0, 0.7);
    crate(-6.7, 3.3, 0.6, 0.9);
    obs.push({ x: -6.5, z: 3.5, r: 0.95, h: 1.4 });
    for (let i = 0; i < 6; i++)
        big.push(
            P(cyl(0.13, 0.13, 1.5, 7), i % 2 ? "#8f6a48" : "#7c5a3e", {
                p: [6.6, 0.14 + (i > 2 ? 0.24 : 0) + (i > 4 ? 0.22 : 0), 3.0 + (i % 3) * 0.28 + (i > 2 ? 0.14 : 0)],
                r: [0, 0, Math.PI / 2],
            }),
        );
    obs.push({ x: 6.6, z: 3.3, r: 0.8, h: 0.8 });
    big.push(P(cyl(0.07, 0.09, 5.6, 6), "#5f4937", { p: [2.9, 2.7, -5.6] }));
    // 營火柴堆
    for (let i = 0; i < 7; i++) {
        const a = (i / 7) * 6.283;
        big.push(
            P(cyl(0.09, 0.11, 1.35, 6), "#6e4c36", {
                p: [Math.sin(a) * 0.4, 0.34, Math.cos(a) * 0.4],
                r: [Math.cos(a) * -0.95, 0, Math.sin(a) * 0.95],
            }),
        );
    }
    for (let i = 0; i < 12; i++) {
        const a = (i / 12) * 6.283;
        big.push(
            P(new THREE.IcosahedronGeometry(0.24, 0), "#9b9186", { p: [Math.sin(a) * 1.15, 0.08, Math.cos(a) * 1.15], r: [i, i * 2, 0] }),
        );
    }
    obs.push({ x: 0, z: 0, r: 1.15, h: 1 });
    scene.add(mesh(big));
    const flag = mesh([P(new THREE.PlaneGeometry(1.7, 0.95, 8, 1), "#c8402f", { p: [0.85, 0, 0] })], MAT2);
    flag.position.set(2.9, 4.9, -5.6);
    const fp = flag.geometry.attributes.position,
        base = fp.array.slice();
    scene.add(flag);
    return {
        obs,
        tick(time: number) {
            const q = Math.floor(time * 12) / 12;
            for (let i = 0; i < fp.count; i++) {
                const x = base[i * 3];
                fp.setZ(i, Math.sin(x * 3.2 - q * 6) * 0.17 * x);
                fp.setY(i, base[i * 3 + 1] - x * 0.09);
            }
            fp.needsUpdate = true;
        },
    };
}

// 粒子：小球實例，靠後製描邊看起來像漫畫煙塵
interface Particle { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; t: number; l: number; grav: number; grow: number }
export class Particles {
    private i = 0;
    private readonly n: number;
    private readonly col: THREE.InstancedBufferAttribute;
    private readonly m: THREE.InstancedMesh;
    private readonly p: Particle[];
    private readonly o = new THREE.Object3D();
    constructor(scene: THREE.Scene, n = 420) {
        this.n = n;
        const g = new THREE.IcosahedronGeometry(1, 1);
        g.deleteAttribute("uv");
        this.col = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
        g.setAttribute("aCol", this.col);
        this.m = new THREE.InstancedMesh(g, MAT, n);
        this.m.frustumCulled = false;
        this.m.layers.set(1);
        scene.add(this.m);
        this.p = Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, t: 0, l: 1, grav: 0, grow: 0 }));
    }
    add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, rgb: Rgb, em = 0, grav = 9, grow = 0) {
        const k = (this.i = (this.i + 1) % this.n);
        Object.assign(this.p[k], { x, y, z, vx, vy, vz, size, l: life, t: life, grav, grow });
        this.col.setXYZW(k, rgb[0], rgb[1], rgb[2], em);
        this.col.needsUpdate = true;
    }
    burst(n: number, x: number, y: number, z: number, sp: number, size: number, life: number, rgb: Rgb, em = 0, grav = 9, grow = 0) {
        for (let i = 0; i < n; i++) {
            const a = rnd(6.283),
                u = rnd(-0.3, 1),
                s = sp * rnd(0.4, 1);
            this.add(x, y, z, Math.sin(a) * s, u * s, Math.cos(a) * s, size * rnd(0.5, 1.2), life * rnd(0.6, 1.1), rgb, em, grav, grow);
        }
    }
    step(dt: number) {
        for (const p of this.p) {
            if (p.t <= 0) continue;
            p.t -= dt;
            p.vy -= p.grav * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            if (p.grav > 2 && p.y < 0.05 + height(p.x, p.z)) {
                p.y = 0.05 + height(p.x, p.z);
                p.vy *= -0.3;
                p.vx *= 0.6;
                p.vz *= 0.6;
            }
            p.size += p.grow * dt;
        }
    }
    draw() {
        const o = this.o;
        this.p.forEach((p, i) => {
            if (p.t <= 0) o.scale.setScalar(0);
            else {
                o.position.set(p.x, p.y, p.z);
                o.scale.setScalar(p.size * Math.min(1, (p.t / p.l) * 2.2));
            }
            o.updateMatrix();
            this.m.setMatrixAt(i, o.matrix);
        });
        this.m.instanceMatrix.needsUpdate = true;
    }
}
