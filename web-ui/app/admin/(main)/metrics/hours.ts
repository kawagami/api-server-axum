export const HOUR_OPTIONS = [24, 72, 168];
export const DEFAULT_HOURS = HOUR_OPTIONS[0];

/** 滿 3 天起改用天數：「168 小時」要心算 */
export const hoursLabel = (hours: number) => (hours >= 72 ? `${hours / 24} 天` : `${hours} 小時`);

/** `?hours=` 只收 HOUR_OPTIONS 裡的值，其他一律退回預設；page.tsx 用它決定首屏範圍 */
export function parseHours(raw: string | string[] | undefined): number {
    const h = Number(raw);
    return HOUR_OPTIONS.includes(h) ? h : DEFAULT_HOURS;
}
