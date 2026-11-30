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
    return text.replace(/[  -   ]/g, " ");
}
