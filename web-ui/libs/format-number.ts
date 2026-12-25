/**
 * 前台數字格式化（金額、數量）。
 *
 * **locale 一律明給**（`useLocale()` 的值），不要寫 `n.toLocaleString()`：不帶 locale 時
 * 吃的是使用者的系統語系，千分位符號會跟網站語系對不上（`1,234` vs `1.234`）。
 */

const intFormats = new Map<string, Intl.NumberFormat>();

/** 整數（四捨五入）加千分位：`1,234` */
export function formatInt(n: number, locale: string): string {
    let f = intFormats.get(locale);
    if (!f) {
        f = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
        intFormats.set(locale, f);
    }
    return f.format(n);
}
