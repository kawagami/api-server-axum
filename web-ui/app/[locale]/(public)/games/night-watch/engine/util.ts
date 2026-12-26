import { rgb } from "./gfx";
export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 兩個角度的最短差 */
export const adiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
/** 與幀率無關的平滑趨近 */
export const damp = (a: number, b: number, k: number, dt: number) => lerp(a, b, 1 - Math.exp(-k * dt));
/** 骨架關節平滑轉到目標角度 */
export const easeRotation = (dt: number, speed: number) => (o: { rotation: { x: number; y: number; z: number } }, x: number, y = 0, z = 0, k = speed) => {
    o.rotation.x = damp(o.rotation.x, x, k, dt);
    o.rotation.y = damp(o.rotation.y, y, k, dt);
    o.rotation.z = damp(o.rotation.z, z, k, dt);
};
export const C = {
    ink: rgb("#3b3550"),
    dust: rgb("#d9c39a"),
    wood: rgb("#a77b4f"),
    spark: rgb("#ffd05a"),
    fire: rgb("#ff8a35"),
    smoke: rgb("#6b6470"),
    red: rgb("#c8402f"),
    gold: rgb("#e0b13e"),
    white: rgb("#fff6dc"),
};
