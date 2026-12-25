/**
 * 後台時間顯示的單一來源。
 *
 * 為什麼要收斂：直接 `new Date(x).toLocaleString()` 會跟著瀏覽器的時區與 locale 跑，
 * 換一台電腦看同一份資料就長得不一樣。這裡把 locale 與時區都釘死
 * （後台不走 i18n，一律繁中 + 台北時間）。
 */

import { plainSpaces } from "./intl-spaces";

export const ADMIN_LOCALE = "zh-TW";
export const ADMIN_TIME_ZONE = "Asia/Taipei";

/** 無值 / 壞值的統一呈現 */
const DASH = "—";

const dateTime = new Intl.DateTimeFormat(ADMIN_LOCALE, {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZone: ADMIN_TIME_ZONE,
});

const dateTimeSeconds = new Intl.DateTimeFormat(ADMIN_LOCALE, {
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZone: ADMIN_TIME_ZONE,
});

const dateOnly = new Intl.DateTimeFormat(ADMIN_LOCALE, {
    year: "numeric", month: "2-digit", day: "2-digit",
    timeZone: ADMIN_TIME_ZONE,
});

const timeOnly = new Intl.DateTimeFormat(ADMIN_LOCALE, {
    hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZone: ADMIN_TIME_ZONE,
});

type DateInput = string | number | Date | null | undefined;

function apply(fmt: Intl.DateTimeFormat, value: DateInput): string {
    if (value === null || value === undefined || value === "") return DASH;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? DASH : plainSpaces(fmt.format(d));
}

/** 2026/07/29 14:03 —— 一般清單、詳情頁用 */
export function formatDateTime(value: DateInput): string {
    return apply(dateTime, value);
}

/** 2026/07/29 14:03:07 —— logs / audit logs 這種要對到秒的用 */
export function formatDateTimeSeconds(value: DateInput): string {
    return apply(dateTimeSeconds, value);
}

/** 2026/07/29 */
export function formatDate(value: DateInput): string {
    return apply(dateOnly, value);
}

/** 14:03 —— 圖表軸標這種只需要時分的用 */
export function formatTimeOfDay(value: DateInput): string {
    return apply(timeOnly, value);
}

/** 時間長度：45 秒 / 3 分 12 秒 / 2 小時 5 分 / 1 天 3 小時 */
export function formatDuration(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} 分 ${s % 60} 秒`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小時 ${m % 60} 分`;
    return `${Math.floor(h / 24)} 天 ${h % 24} 小時`;
}

/** 兩個時間點之間的長度；任一無值 / 壞值回「—」 */
export function formatElapsed(from: DateInput, to: DateInput): string {
    if (from == null || from === "" || to == null || to === "") return DASH;
    const ms = new Date(to).getTime() - new Date(from).getTime();
    return Number.isNaN(ms) ? DASH : formatDuration(ms);
}
