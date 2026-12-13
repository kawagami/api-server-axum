import { plainSpaces } from "./intl-spaces";

/**
 * 前台的日期時間顯示：**locale 跟語系、時區釘死台北**（後台是 `admin-datetime.ts`，連 locale 也釘死 zh-TW）。
 *
 * 時區不能省：server component 跑在 UTC 容器裡，少了會跟瀏覽器差一天（或差 8 小時）。
 * 輸出一律過 `plainSpaces`：SSR 過、client 又重算的字串，Node 與瀏覽器的 ICU 吐的空白字元不同就是 #418。
 * 日期＋星期要一起顯示時用 `intl-spaces.ts` 的 `dateWithWeekday`（那個連有沒有空白都不一致）。
 */
export const SITE_TIME_ZONE = "Asia/Taipei";

const formats = new Map<string, Intl.DateTimeFormat>();

function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
    const key = `${locale}|${JSON.stringify(options)}`;
    let f = formats.get(key);
    if (!f) {
        f = new Intl.DateTimeFormat(locale, { ...options, timeZone: SITE_TIME_ZONE });
        formats.set(key, f);
    }
    return f;
}

/** 依語系格式化（`options` 不必帶 timeZone，一律台北）。字串會先 `new Date()` */
export function formatSiteDate(
    value: Date | string | number,
    locale: string,
    options: Intl.DateTimeFormatOptions,
): string {
    return plainSpaces(formatter(locale, options).format(value instanceof Date ? value : new Date(value)));
}

/** 台北日 `YYYY-MM-DD`（與後端 `taipei_today()` 對齊；en-CA 的輸出剛好是這個格式）。比較「是不是同一天」也用這個 */
export function taipeiDate(value: Date | string | number = new Date()): string {
    return formatter("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" })
        .format(value instanceof Date ? value : new Date(value));
}
