// 畫圖的基本筆觸。座標以畫面中線為 x=0，高 1000（畫面比較高時上下會超出）。
// 畫布與範圍是模組狀態：遊戲畫面與結果圖共用同一套圖，畫之前先呼叫 setCanvas。
export const INK = "#23211f";
export const RED = "#e4442e";
export const YEL = "#ffc933";
export const CREAM = "#fff8e7";
export const SKIN = "#f7cfa4";
export const BOSS = "#eeae86";

export let c!: CanvasRenderingContext2D;
/** 畫面半寬、上緣、下緣 */
export let HW = 360;
export let TOP = 0;
export let BOT = 1000;
let family = "sans-serif";

export function setCanvas(ctx: CanvasRenderingContext2D, area: { hw: number; top: number; bottom: number }) {
    c = ctx;
    c.lineJoin = c.lineCap = "round";
    HW = area.hw;
    TOP = area.top;
    BOT = area.bottom;
}
export function setFont(stack: string) { family = stack; }

export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const ease = (k: number) => 1 - (1 - clamp(k)) ** 3;
/** 兩個 #rrggbb 之間的顏色 */
export const mix = (a: string, b: string, k: number) => {
    const part = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const to = part(b);
    return `rgb(${part(a).map((v, i) => Math.round(v + (to[i] - v) * k)).join(",")})`;
};

export function pen(fill: string | null, width = 6, stroke = INK) {
    if (fill) {
        c.fillStyle = fill;
        c.fill();
    }
    if (width) {
        c.lineWidth = width;
        c.strokeStyle = stroke;
        c.stroke();
    }
}
export function box(x: number, y: number, w: number, h: number, r: number, fill: string | null, width = 6) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    pen(fill, width);
}
export function oval(x: number, y: number, rx: number, ry: number, fill: string, width = 6, rot = 0) {
    c.beginPath();
    c.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, 7);
    pen(fill, width);
}
export function line(pts: [number, number][], width = 6, color = INK) {
    c.beginPath();
    pts.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
    pen(null, width, color);
}
export function curve(x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, width = 6, color = INK, fill: string | null = null) {
    c.beginPath();
    c.moveTo(x0, y0);
    c.quadraticCurveTo(cx, cy, x1, y1);
    pen(fill, width, color);
}
/** 移到 (x, y)、轉 rot、放大 scale 之後再畫 */
export function at(x: number, y: number, rot: number, scale: number, draw: () => void) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.scale(scale, scale);
    draw();
    c.restore();
}

interface TextStyle { fill?: string; edge?: number; edgeColor?: string; align?: CanvasTextAlign; max?: number }
/** 粗體字。max 是最大寬度，超過就縮小（各語系長度差很多）；回傳畫出來的寬度 */
export function text(s: string, x: number, y: number, size: number, { fill = INK, edge = 0, edgeColor = INK, align = "center", max = Infinity }: TextStyle = {}) {
    c.font = `900 ${size}px ${family}`;
    c.textAlign = align;
    c.textBaseline = "middle";
    const full = c.measureText(s).width;
    const k = Math.min(1, max / full);
    if (k < 1) c.font = `900 ${size * k}px ${family}`;
    if (edge) {
        c.lineWidth = edge * k;
        c.strokeStyle = edgeColor;
        c.strokeText(s, x, y);
    }
    c.fillStyle = fill;
    c.fillText(s, x, y);
    return full * k;
}
