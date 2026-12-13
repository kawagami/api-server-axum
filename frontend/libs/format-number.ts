/**
 * 前台數字格式化（金額、盈虧、百分比）。
 *
 * **locale 一律明給**（`useLocale()` 的值），不要寫 `n.toLocaleString()`：不帶 locale 時
 * server 用 Node 的預設語系、瀏覽器用使用者的系統語系，千分位符號不同（`1,234` vs `1.234`）
 * 就是 hydration mismatch（#418）。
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

/** 盈虧金額：`+1,234` / `-1,234`，0 顯示 `+0` */
export function formatSignedInt(n: number, locale: string): string {
    return `${n >= 0 ? '+' : ''}${formatInt(n, locale)}`;
}

/** 漲跌百分比（輸入已是百分比數值）：`+1.23%` / `-1.23%`，0 顯示 `+0.00%` */
export function formatSignedPct(n: number): string {
    return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}
