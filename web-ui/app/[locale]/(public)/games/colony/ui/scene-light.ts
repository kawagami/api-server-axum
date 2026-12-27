// 天色與光線：依一天中的分鐘數在關鍵時刻之間漸變。純函式。

export type Rgb = readonly [number, number, number];

export interface Light {
    skyTop: Rgb;
    skyBottom: Rgb;
    /** 環境光：整個地面乘上這個顏色 */
    ambient: Rgb;
    /** 0 = 大白天、1 = 深夜（燈火與星星的強度） */
    dark: number;
}

/** [小時, 天頂, 地平線, 環境光, 暗度] */
const KEYS: readonly (readonly [number, Rgb, Rgb, Rgb, number])[] = [
    [0, [9, 15, 42], [30, 50, 92], [66, 80, 134], 1],
    [4.5, [12, 20, 52], [44, 62, 108], [72, 84, 138], 1],
    [5.6, [52, 68, 124], [226, 140, 118], [150, 132, 168], 0.6],
    [6.8, [104, 158, 214], [255, 208, 158], [244, 214, 190], 0.1],
    [8.5, [82, 166, 222], [208, 234, 244], [255, 255, 255], 0],
    [15.5, [82, 160, 216], [216, 234, 238], [255, 250, 240], 0],
    [17.6, [98, 118, 184], [255, 186, 120], [250, 202, 160], 0.15],
    [19, [56, 56, 118], [232, 118, 104], [160, 126, 158], 0.6],
    [20.3, [14, 23, 58], [38, 58, 104], [76, 88, 142], 1],
    [24, [9, 15, 42], [30, 50, 92], [66, 80, 134], 1],
];

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const css = (c: Rgb, alpha = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;

export function lightAt(minute: number): Light {
    const h = (((minute / 60) % 24) + 24) % 24;
    const i = Math.max(1, KEYS.findIndex(k => k[0] > h));
    const [a, b] = [KEYS[i - 1], KEYS[i]];
    const t = (h - a[0]) / (b[0] - a[0]);
    return { skyTop: mix(a[1], b[1], t), skyBottom: mix(a[2], b[2], t), ambient: mix(a[3], b[3], t), dark: a[4] + (b[4] - a[4]) * t };
}

/** 襲擊逼近：天色轉暗轉紅，k = 0–1。白天也會暗下來，火把才看得出來 */
export function threaten(light: Light, k: number): Light {
    if (k <= 0) return light;
    const day = 1 - light.dark;
    return {
        skyTop: mix(light.skyTop, [58, 26, 44], 0.75 * k),
        skyBottom: mix(light.skyBottom, [206, 74, 48], 0.72 * k),
        ambient: mix(light.ambient, [150, 96, 104], 0.7 * k * day + 0.15 * k),
        dark: light.dark + day * 0.6 * k,
    };
}

const DAY = 24 * 60;

/** 畫面上的時間往目標時間走 step 分鐘（跨午夜走近的方向）；差太多（離線補算、換局）直接跳過去 */
export function approachMinute(shown: number, target: number, step: number): number {
    const diff = ((target - shown + DAY * 1.5) % DAY) - DAY / 2;
    if (Math.abs(diff) > 60) return target;
    return (shown + Math.sign(diff) * Math.min(Math.abs(diff), step) + DAY) % DAY;
}
