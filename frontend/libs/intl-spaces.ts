/**
 * 把 Intl 輸出裡的特殊空白換成一般空格。
 *
 * ICU 版本不同，同一組 `Intl.DateTimeFormat` 參數吐出來的空白字元不一樣：server 的 Node（ICU 78）
 * 在 zh-TW 日期與時間之間放 U+2009（thin space），較舊的 Chromium 放一般空格；en-US 的 "PM" 前面
 * 新版用 U+202F（narrow no-break space）。SSR 過、client 又重算一次的時間字串只要差這一個字元，
 * React 就報 hydration 錯誤 #418（2026-11-30 在 /blogs 實測到）。時區與 locale 釘死也擋不住這個。
 *
 * 凡是 server 與 client 都會算一次的時間字串都要過這一層。
 */
export function plainSpaces(text: string): string {
    return text.replace(/[\u00a0\u2000-\u200a\u202f\u205f]/g, " ");
}

/**
 * 「日期＋星期」的穩定寫法：日期與星期**分開**格式化，再用固定格式接起來。
 *
 * 同一組 `{ month, day, weekday }` 參數，Node（ICU 78）的 zh-TW 輸出「12月3日週四」、較舊的 Chromium 是
 * 「12月3日 週四」—— 差的不是空白種類而是有沒有空白，plainSpaces 救不了（2026-12-03 在 /food-log 實測 #418）。
 * 單獨格式化日期或星期時各版 ICU 都一致，所以拆開來組：中日文「12月3日（週四）」、英文「December 3 (Thu)」。
 */
export function dateWithWeekday(
    locale: string,
    date: Date,
    dateOpts: Pick<Intl.DateTimeFormatOptions, "month" | "day">,
    timeZone = "Asia/Taipei",
): string {
    const d = plainSpaces(new Intl.DateTimeFormat(locale, { ...dateOpts, timeZone }).format(date));
    const w = plainSpaces(new Intl.DateTimeFormat(locale, { weekday: "short", timeZone }).format(date));
    return /^(zh|ja)/.test(locale) ? `${d}（${w}）` : `${d} (${w})`;
}
