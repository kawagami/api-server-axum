// 不放在 metrics-view.tsx：那是 "use client" 模組，server 的 page.tsx 呼叫不到裡面的函式
export const HOUR_OPTIONS = [24, 72, 168];
export const DEFAULT_HOURS = HOUR_OPTIONS[0];

/** `?hours=` 只收 HOUR_OPTIONS 裡的值，其他一律退回預設；page.tsx 用它決定首屏範圍 */
export function parseHours(raw: string | string[] | undefined): number {
    const h = Number(raw);
    return HOUR_OPTIONS.includes(h) ? h : DEFAULT_HOURS;
}
