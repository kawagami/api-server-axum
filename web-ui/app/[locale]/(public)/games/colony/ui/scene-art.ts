// 殖民地全景的美術：全部用 Canvas 2D 路徑畫，沒有圖檔。單位是場景座標（SCENE_W × SCENE_H），原點在物件底部中心。
// 不會動的東西由 SceneRenderer 先畫成快取貼圖，這裡只管「長什麼樣」。

import type { SeasonId } from '../engine/defs';
import { HORIZON, SCENE_H, SCENE_W, type Act, type Pose } from './scene';

type Ctx = CanvasRenderingContext2D;

/** 固定種子的亂數：每次畫出來的草、葉子位置都一樣 */
export function seeded(seed: number): () => number {
    let a = seed | 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const poly = (c: Ctx, fill: string, ...pts: number[]) => {
    c.fillStyle = fill;
    c.beginPath();
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    c.closePath();
    c.fill();
};
const oval = (c: Ctx, fill: string, x: number, y: number, rx: number, ry = rx) => {
    c.fillStyle = fill;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    c.fill();
};
const line = (c: Ctx, stroke: string, width: number, ...pts: number[]) => {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
    c.stroke();
};

interface Palette {
    grass: [string, string, string];
    tuft: [string, string];
    pine: [string, string, string];
    leaf: [string, string, string];
}
const PALETTE: Record<SeasonId, Palette> = {
    spring: { grass: ['#a9c978', '#83b05c', '#5f8f49'], tuft: ['#c5dc8c', '#5a8a45'], pine: ['#2f5d4a', '#3f7658', '#5c9468'], leaf: ['#5d9150', '#85b562', '#b9d782'] },
    summer: { grass: ['#93b964', '#6b9d4c', '#477c3d'], tuft: ['#b0cd72', '#40733a'], pine: ['#28513f', '#36694b', '#508559'], leaf: ['#3e7544', '#5f994f', '#92bf65'] },
    autumn: { grass: ['#d9bd7a', '#bd9552', '#94703d'], tuft: ['#ecd08a', '#8a6636'], pine: ['#33523f', '#46694a', '#678258'], leaf: ['#a94e2c', '#d47a35', '#f0ae4e'] },
    winter: { grass: ['#f3f7fb', '#dbe6f0', '#b6c8da'], tuft: ['#ffffff', '#9fb2c5'], pine: ['#36564f', '#4a6d62', '#e9f1f7'], leaf: ['#b9c9d8', '#dce7f0', '#ffffff'] },
};

/** 地面：漸層、色塊、踩出來的泥土地、草叢、季節點綴。整張以場景座標畫 */
export function drawGround(c: Ctx, season: SeasonId) {
    const p = PALETTE[season];
    const winter = season === 'winter';
    const rand = seeded(7);
    const g = c.createLinearGradient(0, HORIZON, 0, SCENE_H);
    g.addColorStop(0, p.grass[0]);
    g.addColorStop(0.45, p.grass[1]);
    g.addColorStop(1, p.grass[2]);
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, SCENE_H);
    c.lineTo(0, HORIZON + 6);
    c.bezierCurveTo(90, HORIZON - 4, 150, HORIZON + 5, 230, HORIZON + 1);
    c.bezierCurveTo(300, HORIZON - 3, 350, HORIZON + 6, SCENE_W, HORIZON + 1);
    c.lineTo(SCENE_W, SCENE_H);
    c.fill();
    c.save();
    c.clip();

    // 柔和的明暗色塊，遠的扁、近的大
    for (let i = 0; i < 46; i++) {
        const y = HORIZON + 8 + rand() * (SCENE_H - HORIZON);
        const k = (y - HORIZON) / (SCENE_H - HORIZON);
        c.globalAlpha = 0.13;
        oval(c, rand() < 0.5 ? p.tuft[0] : p.tuft[1], rand() * SCENE_W, y, 18 + k * 34, 2 + k * 5);
    }
    // 營火到各處踩出來的泥土地
    const dirt = winter ? '195,185,172' : '180,138,88';
    for (const [x, y, rx, ry, a] of [[206, 170, 64, 18, 1], [206, 138, 32, 26, 0.75], [276, 142, 70, 15, 0.65], [120, 174, 84, 10, 0.55], [312, 174, 62, 12, 0.65], [140, 111, 80, 8, 0.65]]) {
        // 邊緣淡出，像慢慢踩出來的
        c.save();
        c.translate(x, y);
        c.scale(1, ry / rx);
        const d = c.createRadialGradient(0, 0, 0, 0, 0, rx);
        d.addColorStop(0, `rgba(${dirt},${a * 0.85})`);
        d.addColorStop(0.5, `rgba(${dirt},${a * 0.6})`);
        d.addColorStop(1, `rgba(${dirt},0)`);
        c.globalAlpha = 1;
        c.fillStyle = d;
        c.fillRect(-rx, -rx, rx * 2, rx * 2);
        c.restore();
    }
    c.globalAlpha = 1;
    // 草叢
    for (let i = 0; i < 300; i++) {
        const x = rand() * SCENE_W;
        const y = HORIZON + 8 + Math.pow(rand(), 0.8) * (SCENE_H - HORIZON - 8);
        const h = 1.2 + ((y - HORIZON) / (SCENE_H - HORIZON)) * 3;
        if (Math.hypot((x - 206) / 52, (y - 168) / 15) < 1) continue;
        c.globalAlpha = 0.75;
        const col = p.tuft[rand() < 0.45 ? 0 : 1];
        line(c, col, 0.55, x - h * 0.5, y - h * 0.8, x, y, x + h * 0.5, y - h * 0.9);
        line(c, col, 0.55, x, y, x + 0.2, y - h * 1.2);
    }
    // 花、落葉、小石頭
    const dots = season === 'spring' ? ['#fff7d6', '#f7b7c8', '#f5d565'] : season === 'summer' ? ['#fff7d6', '#e9d86a'] : season === 'autumn' ? ['#c9582d', '#e59a3c', '#a34326'] : ['#ffffff'];
    for (let i = 0; i < 80; i++) {
        c.globalAlpha = 0.9;
        oval(c, dots[Math.floor(rand() * dots.length)], rand() * SCENE_W, HORIZON + 14 + rand() * 98, 0.9, 0.65);
    }
    c.restore();
}

/** 地平線上的遠樹林 */
export function drawTreeline(c: Ctx, season: SeasonId) {
    const p = PALETTE[season];
    const rand = seeded(21);
    for (let row = 0; row < 2; row++) {
        c.globalAlpha = row === 0 ? 0.55 : 0.9;
        for (let x = -4; x < SCENE_W + 6; x += 4 + rand() * 4) {
            // 中間留空，看得到遠山
            const edge = Math.abs(x - 215) / 215;
            const h = (5 + rand() * 7) * (0.45 + edge * 0.95);
            const y = HORIZON + 5 + row * 2;
            const col = p.pine[row === 0 ? 1 : 0];
            poly(c, col, x - h * 0.34, y, x, y - h, x + h * 0.34, y);
            if (season === 'winter') poly(c, '#eaf2f8', x - h * 0.13, y - h * 0.62, x, y - h, x + h * 0.13, y - h * 0.62);
        }
    }
    c.globalAlpha = 1;
}

export function drawPine(c: Ctx, season: SeasonId, seed: number) {
    const p = PALETTE[season];
    const rand = seeded(seed);
    poly(c, '#5b3a26', -1.8, 0, -1.2, -12, 1.2, -12, 1.8, 0);
    poly(c, '#7a5236', -1.8, 0, -1.2, -12, -0.2, -12, -0.4, 0);
    const tiers = 5;
    for (let i = 0; i < tiers; i++) {
        const w = 13 - i * 2.1;
        const y = -7 - i * 7.2;
        const top = y - 13;
        // 鋸齒狀下緣
        const skirt = (x0: number, x1: number, col: string) => {
            const pts = [0, top];
            const n = 5;
            for (let k = 0; k <= n; k++) pts.push(x0 + ((x1 - x0) * k) / n, y + (k % 2 === 0 ? 1.6 : -0.6) + rand() * 0.6);
            poly(c, col, ...pts);
        };
        skirt(-w, w, p.pine[0]);
        skirt(-w, w * 0.25, p.pine[1]);
        skirt(-w * 0.95, -w * 0.3, p.pine[2]);
    }
}

export function drawLeafTree(c: Ctx, season: SeasonId, seed: number) {
    const p = PALETTE[season];
    const rand = seeded(seed);
    line(c, '#5b3a26', 3, 0, 0, 0.5, -14);
    line(c, '#7a5236', 1, -0.8, 0, -0.4, -14);
    for (const [x, y] of [[-8, -24], [8, -25], [-3, -31], [5, -32]]) line(c, '#5b3a26', 1.4, 0.4, -12, x, y);
    if (season === 'winter') {
        for (const [x, y] of [[-8, -24], [8, -25], [-3, -31], [5, -32]]) line(c, '#ffffff', 0.7, x * 0.5, y * 0.7 - 4.5, x, y - 0.6);
        return;
    }
    const blobs = Array.from({ length: 16 }, () => {
        const a = rand() * Math.PI * 2;
        const d = Math.sqrt(rand());
        return [Math.cos(a) * d * 11, -25 + Math.sin(a) * d * 9, 4 + rand() * 3] as const;
    });
    for (const [x, y, r] of blobs) oval(c, p.leaf[0], x, y + 1.6, r);
    for (const [x, y, r] of blobs) oval(c, p.leaf[1], x - 1, y - 0.6, r * 0.84);
    for (const [x, y, r] of blobs) if (y < -22 && x < 5) oval(c, p.leaf[2], x - 2, y - 2, r * 0.45);
}

export function drawBush(c: Ctx, season: SeasonId) {
    const p = PALETTE[season];
    for (const [x, y, r] of [[-4, -3, 4], [3, -3.4, 4.6], [0, -5.4, 4]]) oval(c, p.leaf[0], x, y, r, r * 0.85);
    for (const [x, y, r] of [[-4.6, -4, 2.8], [2, -4.8, 3.2], [-0.8, -6.6, 2.6]]) oval(c, p.leaf[1], x, y, r, r * 0.8);
}

export function drawStump(c: Ctx) {
    poly(c, '#6b452c', -3.4, 0, -2.8, -4, 2.8, -4, 3.4, 0);
    oval(c, '#d3a873', 0, -4, 2.8, 1.2);
    oval(c, '#a87b4d', 0, -4, 1.3, 0.5);
}

/** 採石場的岩石：切面分亮、中、暗 */
export function drawRock(c: Ctx, size: number, snow: boolean) {
    c.save();
    c.scale(size, size);
    poly(c, '#6d7278', -11, 0, -9, -7, -3, -12, 4, -10.5, 10, -5, 11, 0);
    poly(c, '#959ba1', -11, 0, -9, -7, -3, -12, -1, -5, -4, 0);
    poly(c, '#b9bfc3', -9, -7, -3, -12, 4, -10.5, -1, -5);
    poly(c, '#5a5f66', 4, -10.5, 10, -5, 11, 0, 5, 0);
    line(c, '#4c5157', 0.5, 1, -8, 2.5, -4, 1.5, -1);
    if (snow) poly(c, '#ffffff', -9, -7.4, -3, -12.6, 4, -11, 6, -8.6, 1, -9.2, -3, -8);
    c.restore();
}

/** 一塊田（左上角在原點，約 25×17 的梯形） */
export function drawField(c: Ctx, season: SeasonId, seed: number) {
    const rand = seeded(seed);
    const winter = season === 'winter';
    poly(c, winter ? '#7d6753' : '#5f3d25', 1.5, 0, 23.5, 0, 25, 17, 0, 17);
    for (let r = 0; r < 4; r++) {
        const y = 3 + r * 4;
        const inset = 1.2 - r * 0.3;
        c.globalAlpha = 0.95;
        line(c, winter ? '#937c66' : '#7f5534', 1.7, inset + 1, y, 23.6 - inset, y);
        if (winter) { c.globalAlpha = 0.8; line(c, '#ffffff', 1, inset + 1, y - 0.8, 23 - inset - rand() * 6, y - 0.8); }
        c.globalAlpha = 1;
        for (let k = 0; k < 7; k++) {
            const x = inset + 2.2 + k * 3.2 + rand() * 0.6;
            if (winter) { line(c, '#6b5a45', 0.6, x, y, x + 0.3, y - 1.4); continue; }
            const h = season === 'spring' ? 2.6 : season === 'summer' ? 4.8 : 5.8;
            const stem = season === 'autumn' ? '#c9962f' : '#4d8a3a';
            line(c, stem, 0.7, x, y, x + 0.3, y - h);
            line(c, season === 'autumn' ? '#e6bd4f' : '#7dba50', 0.8, x - 1.2, y - h * 0.75, x, y - h * 0.3, x + 1.3, y - h * 0.8);
            if (season === 'autumn') oval(c, '#f6d877', x + 0.3, y - h, 0.8, 1.5);
        }
    }
}

export function drawStorehouse(c: Ctx, snow: boolean) {
    poly(c, '#8a5a34', -12, 0, -12, -13, 12, -13, 12, 0);
    for (let y = -11; y < 0; y += 2.6) line(c, '#6e4526', 0.5, -12, y, 12, y);
    poly(c, '#a9713f', -12, 0, -12, -13, -10.4, -13, -10.4, 0);
    poly(c, '#5a371f', 10.4, 0, 10.4, -13, 12, -13, 12, 0);
    // 門與小窗
    poly(c, '#4a2c19', -4, 0, -4, -9, 4, -9, 4, 0);
    line(c, '#9a6a3f', 0.7, -3.4, -0.6, 3.4, -8.4);
    line(c, '#9a6a3f', 0.7, 3.4, -0.6, -3.4, -8.4);
    poly(c, '#ffd98a', 6, -6.4, 6, -9.4, 9, -9.4, 9, -6.4);
    // 茅草屋頂
    poly(c, '#6f4a26', -15, -11.6, -8, -22, 8, -22, 15, -11.6);
    poly(c, '#b98645', -15, -12.6, -8, -23, 8, -23, 15, -12.6);
    for (let i = 0; i < 9; i++) line(c, i % 2 ? '#94652f' : '#d6a65d', 0.6, -7 + i * 1.75, -22.4, -13 + i * 3.25, -13.2);
    if (snow) poly(c, '#f7fbff', -14, -14, -8, -23.8, 8, -23.8, 13.4, -15, 9, -16.4, 4, -14.6, -2, -16.2, -8, -14.4);
}

const TENTS = [['#d98b4a', '#b4622f', '#f0b273'], ['#8fa6a0', '#647d7a', '#b9cbc4'], ['#c7705a', '#994838', '#e39a83'], ['#d3b36a', '#a88540', '#ecd598']];
export function drawTent(c: Ctx, i: number, snow: boolean) {
    const [mid, dark, light] = TENTS[i % TENTS.length];
    poly(c, dark, 0, -17, 12, 0, 5, 0);
    poly(c, mid, 0, -17, -12, 0, 5, 0);
    poly(c, light, 0, -17, -12, 0, -8.4, 0);
    // 掀開的門簾
    poly(c, '#3a2620', 0, -13, -4.6, 0, 3.4, 0);
    poly(c, light, 0, -13, 3.4, 0, 1.4, 0);
    line(c, '#5b3a26', 0.8, 0, -17, 1.2, -19.6);
    line(c, '#5b3a26', 0.8, 0, -17, -1.2, -19.6);
    line(c, '#e8dcc3', 0.35, -8, -5.6, -14, 1);
    line(c, '#e8dcc3', 0.35, 8, -5.6, 14, 1);
    if (snow) poly(c, '#f7fbff', 0, -17.6, -6.6, -7.8, -4.6, -9, -2, -8.8, 0, -11, 3, -9.4, 6, -8.4);
}

export function drawTower(c: Ctx, levels: number, snow: boolean) {
    for (let i = 0; i < levels; i++) {
        const w = 11 - i * 0.7;
        const y = -i * 12;
        poly(c, '#8d8880', -w, y, -w, y - 12, w, y - 12, w, y);
        poly(c, '#b1aba0', -w, y, -w, y - 12, -w * 0.45, y - 12, -w * 0.45, y);
        poly(c, '#6b665f', w * 0.55, y, w * 0.55, y - 12, w, y - 12, w, y);
        for (let r = 0; r < 3; r++) {
            line(c, '#746e66', 0.4, -w, y - r * 4, w, y - r * 4);
            for (let k = -1; k <= 1; k++) line(c, '#746e66', 0.4, k * 6 + (r % 2) * 3, y - r * 4, k * 6 + (r % 2) * 3, y - r * 4 - 4);
        }
        poly(c, '#5f5a53', -w - 0.8, y - 12, w + 0.8, y - 12, w + 0.8, y - 10.8, -w - 0.8, y - 10.8);
        if (i === 0) { poly(c, '#4a2c19', -3, 0, -3, -7, 3, -7, 3, 0); oval(c, '#4a2c19', 0, -7, 3, 2.4); }
        else if (i < 4) poly(c, '#ffd98a', -1.6, y - 4, -1.6, y - 9, 1.6, y - 9, 1.6, y - 4);
    }
    if (levels < 5) return;
    poly(c, '#38302b', -5, -50, -5, -58, 5, -58, 5, -50);
    poly(c, '#f0c14b', -2.8, -51, -1.6, -56, 1.6, -56, 2.8, -51);
    oval(c, '#b98a26', 0, -51, 2.8, 0.8);
    poly(c, '#7c2f2b', -11, -59, 0, -76, 11, -59);
    poly(c, '#a9483c', -11, -59, 0, -76, -2, -59);
    if (snow) poly(c, '#f7fbff', -6, -66.8, 0, -76.6, 6, -66.8, 2, -68.6, -2, -66.4);
}

export function drawBench(c: Ctx, kind: 'research' | 'craft') {
    line(c, '#4f3421', 1.4, -8, 0, -7.4, -7);
    line(c, '#4f3421', 1.4, 8, 0, 7.4, -7);
    poly(c, '#7d5233', -10, -5.6, -9, -8.4, 9, -8.4, 10, -5.6);
    poly(c, '#a8764a', -9.6, -6.8, -9, -8.6, 9, -8.6, 9.6, -6.8);
    if (kind === 'research') {
        poly(c, '#f3e8cf', -5.6, -8, -5, -10, 0, -9.2, 0, -7.6);
        poly(c, '#ddcfae', 5, -8, 5, -10, 0, -9.2, 0, -7.6);
        poly(c, '#5fb6c9', 6, -8.4, 7, -11, 7, -13, 8.2, -13, 8.2, -11, 9.2, -8.4);
        poly(c, '#8a3f39', -9, -8.4, -9, -12.4, -7.4, -12.4, -7.4, -8.4);
        poly(c, '#3f6a55', -7.2, -8.4, -7.2, -11.8, -6, -11.8, -6, -8.4);
    } else {
        poly(c, '#6b7280', -6, -8.4, -5, -11, 1, -11, 3.4, -10.2, 0.6, -9.6, 0.6, -8.4);
        line(c, '#b45309', 0.9, 4, -8.8, 8, -9.6);
        poly(c, '#d0b07a', 4.6, -8.6, 4.6, -10, 7.4, -10, 7.4, -8.6);
    }
}

export function drawCrate(c: Ctx) {
    poly(c, '#b57f46', -4, 0, -4, -7.4, 4, -7.4, 4, 0);
    poly(c, '#d2a062', -4, -7.4, -2.8, -8.8, 5, -8.8, 4, -7.4);
    poly(c, '#855a2f', 4, 0, 4, -7.4, 5, -8.8, 5, -1.4);
    line(c, '#7b522b', 0.8, -3.6, -0.5, 3.6, -7);
    line(c, '#7b522b', 0.6, -4, -0.3, 4, -0.3);
    line(c, '#7b522b', 0.6, -4, -7.1, 4, -7.1);
}

export function drawScaffold(c: Ctx) {
    poly(c, '#a9713f', -13, 0, -13, -8, 13, -8, 13, 0);
    for (let x = -10; x < 13; x += 4) line(c, '#7d5233', 0.5, x, 0, x, -8);
    for (const x of [-14, 0, 14]) line(c, '#7a5236', 1.3, x, 1, x, -22);
    for (const y of [-9, -18]) line(c, '#c4935a', 1.5, -16, y, 16, y);
    line(c, '#9a6a3f', 0.9, -14, 0, 0, -18);
    line(c, '#9a6a3f', 0.9, 14, 0, 0, -18);
    poly(c, '#c4935a', -10, -18.8, -10, -20.6, -2, -20.6, -2, -18.8);
}

export function drawFirePit(c: Ctx) {
    oval(c, '#3b302a', 0, 0, 8, 3);
    line(c, '#6b452c', 2.4, -6, 1, 5, -2.4);
    line(c, '#54331f', 2.4, 6, 1, -5, -2.4);
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        oval(c, i % 2 ? '#8d8f91' : '#73767a', Math.cos(a) * 8.4, Math.sin(a) * 3.2 + 0.4, 1.8, 1.3);
    }
    // 吊鍋架
    line(c, '#4f3421', 0.9, -9, 1, -7, -15, 7, -15, 9, 1);
}

export function drawPot(c: Ctx) {
    line(c, '#2f2a28', 0.5, 0, -15, 0, -11);
    oval(c, '#33302f', 0, -9, 3.6, 2.8);
    oval(c, '#57504c', 0, -11, 3.4, 0.9);
}

/** 火焰：三層，隨時間晃動 */
export function drawFlame(c: Ctx, t: number) {
    for (const [w, h, col, k] of [[5.4, 12, '#e8542a', 0], [3.8, 9, '#ff9a3c', 1.7], [2, 5.4, '#ffe9a3', 3.1]] as const) {
        const sway = Math.sin(t * 7 + k) * 1.1 + Math.sin(t * 11 + k * 2) * 0.6;
        const top = -h * (0.88 + Math.sin(t * 9 + k) * 0.12);
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(-w, -1);
        c.bezierCurveTo(-w * 1.2, top * 0.5, -w * 0.2 + sway * 0.4, top * 0.6, sway, top);
        c.bezierCurveTo(w * 0.3 + sway * 0.4, top * 0.6, w * 1.2, top * 0.5, w, -1);
        c.quadraticCurveTo(0, 1.6, -w, -1);
        c.fill();
    }
}

/** 一段木柵（左下角在原點，寬 72） */
export function drawPalisade(c: Ctx, snow: boolean) {
    line(c, '#5e3c23', 1.6, 0, -4, 71, -4);
    for (let k = 0; k < 12; k++) {
        const x = k * 6;
        const h = 11 + (k % 3) * 1.1;
        poly(c, '#7a4f2e', x, 2, x, -h + 2.4, x + 2.4, -h, x + 4.8, -h + 2.4, x + 4.8, 2);
        poly(c, '#a06e42', x, 2, x, -h + 2.4, x + 2.4, -h, x + 1.8, 2);
        if (snow) poly(c, '#f7fbff', x, -h + 3, x + 2.4, -h - 0.4, x + 4.8, -h + 3);
    }
}

export function drawWagon(c: Ctx) {
    poly(c, '#7d5233', -16, -5, -17, -10, 17, -10, 16, -5);
    line(c, '#a8764a', 1, -17, -10, 17, -10);
    c.fillStyle = '#efe2c4';
    c.beginPath();
    c.moveTo(-15, -10);
    c.bezierCurveTo(-18, -26, 18, -26, 15, -10);
    c.fill();
    for (const x of [-8, 0, 8]) line(c, '#cdbb94', 0.7, x, -10, x * 0.95, -21);
    oval(c, '#5a4636', 13, -14, 2, 4);
}

/** 車輪，roll = 轉了幾弧度 */
export function drawWheels(c: Ctx, roll: number) {
    for (const x of [-10, 10]) {
        oval(c, '#3f2a1c', x, -4, 5);
        oval(c, '#8a6242', x, -4, 3.7);
        for (let i = 0; i < 4; i++) {
            const a = (i * Math.PI) / 4 + roll;
            line(c, '#3f2a1c', 0.6, x - Math.cos(a) * 4, -4 - Math.sin(a) * 4, x + Math.cos(a) * 4, -4 + Math.sin(a) * 4);
        }
        oval(c, '#3f2a1c', x, -4, 1.1);
    }
}

/** 拉車的馬，面向左；walk = 步伐相位，null = 站著 */
export function drawHorse(c: Ctx, walk: number | null, t: number) {
    const step = walk === null ? 0 : Math.sin(walk) * 2.6;
    const nod = walk === null ? Math.sin(t * 1.1) * 0.5 : Math.sin(walk * 2) * 0.5;
    const coat = '#8a5636';
    line(c, '#4f3421', 0.8, 5, -8, 13, -8);
    for (const [x, k] of [[-4.4, -1], [4.6, 1]]) line(c, '#5f3a25', 1.7, x, -7, x + step * k, -0.5);
    line(c, '#2f211b', 1.5, 7, -11, 9, -8.4 + Math.sin(t * 2) * 0.4, 8.4, -5);
    oval(c, coat, 0.6, -9.4, 7.2, 3.6);
    for (const [x, k] of [[-5.4, 1], [5.6, -1]]) line(c, coat, 1.9, x, -7.6, x + step * k, -0.5);
    line(c, coat, 3.6, -5, -10.6, -8.4, -15.6 + nod);
    line(c, coat, 2.8, -8.6, -16 + nod, -12, -14.2 + nod);
    line(c, '#2f211b', 1.5, -3.6, -12.6, -7, -17.4 + nod);
    poly(c, coat, -8.6, -17 + nod, -8, -19.4 + nod, -7, -17 + nod);
    oval(c, '#1d1512', -9.6, -16 + nod, 0.45);
    poly(c, '#a9483c', -2.6, -13, 3, -13, 3.6, -8.6, -2.6, -8.6);
}

/** 拿火把的襲擊者，面向左；walk = 步伐相位 */
export function drawRaider(c: Ctx, t: number, walk: number) {
    const sway = Math.sin(t * 2) * 0.5;
    const step = Math.sin(walk) * 2;
    line(c, '#1e1a1d', 2, -0.8, -6, -1.2 + step, 0);
    line(c, '#1e1a1d', 2, 0.8, -6, 1.2 - step, 0);
    c.save();
    c.translate(0, -Math.abs(Math.cos(walk)) * 0.6);
    poly(c, '#2b2328', -4, -4, -3, -13, 3, -13, 4.4, -4);
    poly(c, '#4a3036', -4, -4, -3, -13, -1.6, -13, -2, -4);
    oval(c, '#2b2328', sway * 0.4, -15, 3.2, 3.6);
    oval(c, '#120e10', sway * 0.4 - 1.2, -14.8, 1.7, 2);
    oval(c, '#ff8a4a', sway * 0.4 - 1.7, -15.1, 0.4);
    line(c, '#1e1a1d', 1.6, -2, -11, -6, -11 + sway);
    line(c, '#5b3a26', 1.1, -6, -8 + sway, -6.6, -18 + sway);
    c.translate(-6.6, -18 + sway);
    c.scale(0.42, 0.42);
    drawFlame(c, t);
    c.restore();
}

export function drawFlag(c: Ctx, t: number) {
    line(c, '#6b452c', 1.3, 0, 0, 0, -22);
    c.fillStyle = '#c4453a';
    c.beginPath();
    c.moveTo(0, -22);
    c.quadraticCurveTo(6, -22 + Math.sin(t * 3) * 2, 13, -18.5 + Math.sin(t * 3 + 1) * 1.6);
    c.quadraticCurveTo(6, -17 + Math.sin(t * 3) * 1.5, 0, -14.5);
    c.fill();
}

const HAIR = ['#3a2a22', '#6b4426', '#1f1d22', '#a86a35', '#5a5552', '#7d2f22'];
const SKIN = ['#f3cba6', '#e0ac83', '#c58a62', '#f7d9bd'];

export interface PersonLook {
    id: number;
    color: string;
    pose: Pose;
    act: Act;
    /** 走路的步伐相位；null = 站定 */
    walk: number | null;
    /** 面向：1 右、-1 左 */
    dir: 1 | -1;
}

/** 一個人，腳底在原點，身高約 18 */
export function drawPerson(c: Ctx, p: PersonLook, t: number) {
    const hair = HAIR[p.id % HAIR.length];
    const skin = SKIN[p.id % SKIN.length];
    const time = t + p.id * 0.7;
    c.save();
    c.scale(p.dir, 1);

    if (p.pose === 'lie' && p.walk === null) {
        const breath = Math.sin(time * 1.6) * 0.25;
        oval(c, '#e9dcc0', 7, -1.4, 3.4, 1.5);
        oval(c, skin, 7, -2.8, 2.7);
        oval(c, hair, 7.7, -3.5, 2.5, 2.1);
        c.fillStyle = p.color;
        c.beginPath();
        c.moveTo(-9, 0);
        c.quadraticCurveTo(-9, -3.4, -4, -3.8 - breath);
        c.quadraticCurveTo(2, -5 - breath, 5, -3.4);
        c.lineTo(5.4, 0);
        c.fill();
        c.globalAlpha = 0.25;
        line(c, '#ffffff', 0.8, -6, -2.8, 3.6, -3.7 - breath);
        c.restore();
        return;
    }

    const sit = p.pose === 'sit' && p.walk === null;
    const step = p.walk === null ? 0 : Math.sin(p.walk);
    const bob = p.walk === null ? Math.sin(time * 1.8) * 0.2 : -Math.abs(Math.cos(p.walk)) * 0.7;
    const pants = '#4a4650';
    if (sit) {
        line(c, pants, 2.3, 0, -1.6, 4, -2.4, 5, 0);
        c.translate(0, 4);
    } else {
        line(c, pants, 2.2, -0.8, -6, -1.3 - step * 2.6, -0.6);
        line(c, '#37343c', 2.2, 0.8, -6, 1.3 + step * 2.6, -0.6);
    }
    c.translate(0, bob);

    const swing = Math.sin(time * 4.4);
    // 工作時身體跟著揮動前傾
    const working = p.walk === null && p.act !== null && p.act !== 'eat' && p.act !== 'research';
    if (working) c.rotate(0.08 + swing * 0.05);

    // 後手
    line(c, p.color, 1.9, -1.6, -11, -2.4 + step * 1.8, -7.4);
    // 上衣、腰帶、亮面
    c.fillStyle = p.color;
    c.beginPath();
    c.roundRect(-3.3, -12.6, 6.6, 7.6, 2);
    c.fill();
    c.globalAlpha = 0.22;
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.roundRect(1, -12.4, 2.1, 6.6, 1);
    c.fill();
    c.globalAlpha = 1;
    line(c, '#46301f', 0.9, -2.9, -6, 2.9, -6);
    // 頭
    oval(c, skin, 0.3, -15.4, 3.1);
    c.fillStyle = hair;
    c.beginPath();
    c.arc(0, -15.9, 3.3, Math.PI * 0.86, Math.PI * 1.98);
    c.quadraticCurveTo(0.6, -16.4, -1.2, -14.4);
    c.fill();
    if (p.id % 3 === 0) {
        // 草帽
        oval(c, '#dcb765', 0, -17.4, 5, 1.2);
        oval(c, '#eccb80', 0, -18.4, 2.8, 1.8);
    }
    oval(c, '#2a2020', 1.9, -15.3, 0.42, 0.6);

    // 前手與工具
    if (p.walk !== null || p.act === null) {
        line(c, p.color, 1.9, 1.6, -11, 2.2 - step * 2.2, -7.4);
        oval(c, skin, 2.2 - step * 2.2, -6.9, 0.95);
    } else if (p.act === 'research') {
        line(c, p.color, 1.9, 1.4, -10.8, 4.4, -9.4);
        poly(c, '#f3e8cf', 3.4, -9.2, 4.4, -11.8, 7.4, -11.2, 6.6, -8.6);
    } else if (p.act === 'eat') {
        const lift = Math.max(0, swing) * 1.6;
        line(c, p.color, 1.9, 1.4, -10.8, 4, -9.2 - lift);
        c.fillStyle = '#a9713f';
        c.beginPath();
        c.arc(5, -9.6 - lift, 2, 0, Math.PI);
        c.fill();
    } else {
        c.save();
        c.translate(1.6, -10.8);
        c.rotate(p.act === 'cook' ? 0.6 + swing * 0.12 : -0.5 + swing * 0.75);
        line(c, p.color, 1.9, 0, 0, 4.4, 0);
        oval(c, skin, 4.7, 0, 1);
        const wood = '#8a5f3a';
        switch (p.act) {
            case 'wood':
                line(c, wood, 1.1, 3.4, 1.6, 7.4, -7);
                poly(c, '#c9d0d6', 6, -7.4, 8.2, -8.4, 11, -5.2, 7.4, -4.6);
                break;
            case 'stone':
                line(c, wood, 1.1, 3.4, 1.6, 7.4, -7);
                line(c, '#aeb6bd', 1.5, 3.6, -8.6, 7.4, -7.4, 10.6, -4);
                break;
            case 'farm':
                line(c, wood, 1, 2, 2, 10.4, -5);
                line(c, '#aeb6bd', 1.6, 10.4, -5, 12, -2.6);
                break;
            case 'cook':
                line(c, wood, 0.9, 4.6, 0, 9, 2.6);
                break;
            case 'train':
                line(c, '#a8764a', 1.3, 2, 2, 11, -8);
                break;
            default: // 工藝、建造：槌子
                line(c, wood, 1, 4.4, 1, 6.6, -4.4);
                line(c, '#7b828a', 2.4, 5, -5.2, 8.4, -4);
        }
        c.restore();
    }
    c.restore();
}
