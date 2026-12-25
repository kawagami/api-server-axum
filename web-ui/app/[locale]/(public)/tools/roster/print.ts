/**
 * 列印用的獨立 HTML（純函式，可單測）。
 *
 * **為什麼不用 `@media print` 藏掉頁面其他部分**：網站的 header、背景粒子、設定卡片都得逐一藏，
 * 漏一個就多印一頁；而且班表在頁面上是可橫捲的窄容器，印出來會被切掉。
 * 改成另外組一份只有班表的 HTML，丟進隱藏 iframe 列印：A4 橫向、字放大、黑白也看得清楚。
 */

export interface PrintData {
    lang: string;
    title: string;
    staffHeader: string;
    columns: { day: string; weekday: string; holiday: boolean }[];
    rows: { name: string; cells: string[]; totals: string[] }[];
    totalHeaders: string[];
    footer: { label: string; cells: string[] }[];
    legend: string;
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** 顯示寬度：全形字 1、半形字 0.5（單位是「一個中文字」） */
export function textWidth(value: string): number {
    return [...value].reduce((sum, c) => sum + (c.charCodeAt(0) < 0x2e80 ? 0.5 : 1), 0);
}

/** 日期欄約 7mm，放得下 18pt。字多的代碼要縮小：被切掉的話「白班A」「白班B」印出來會一樣。1.7 字以內用原本大小 */
function fitStyle(value: string): string {
    const width = textWidth(value);
    return width > 1.7 ? ` style="font-size:${Math.min(9, Math.floor(180 / width) / 10)}pt"` : "";
}

const STYLE = `
@page { size: A4 landscape; margin: 8mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif; color: #000; }
h1 { font-size: 16pt; margin: 0 0 3mm; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10.5pt; }
th, td { border: 1px solid #555; text-align: center; padding: 1mm 0; overflow: hidden; white-space: nowrap; }
th.name, td.name { width: 22mm; text-align: left; padding-left: 1.5mm; }
td.name { white-space: normal; overflow-wrap: anywhere; }
.holiday { background: #e5e5e5; }
.weekday { display: block; font-size: 7.5pt; font-weight: normal; }
.total { background: #f3f3f3; font-weight: bold; }
/* 統計欄表頭（D、休、假…）跟日期欄一樣窄（約 7mm），日文「休暇」這種兩個字的表頭在 10.5pt 會被切掉 */
thead th.total { font-size: 9pt; }
tfoot td, tfoot th { font-size: 9pt; }
tr { page-break-inside: avoid; }
p.legend { font-size: 9.5pt; margin: 2mm 0 0; }
`;

export function buildPrintHtml(data: PrintData): string {
    const e = escapeHtml;
    const head = data.columns
        .map(c => `<th class="${c.holiday ? "holiday" : ""}">${e(c.day)}<span class="weekday">${e(c.weekday)}</span></th>`)
        .join("");
    const totalHead = data.totalHeaders.map(h => `<th class="total"${fitStyle(h)}>${e(h)}</th>`).join("");
    const body = data.rows
        .map(
            row =>
                `<tr><td class="name">${e(row.name)}</td>${row.cells
                    .map((cell, d) => `<td class="${data.columns[d]?.holiday ? "holiday" : ""}"${fitStyle(cell)}>${e(cell)}</td>`)
                    .join("")}${row.totals.map(t => `<td class="total">${e(t)}</td>`).join("")}</tr>`,
        )
        .join("");
    const foot = data.footer
        .map(
            row =>
                `<tr><th class="name">${e(row.label)}</th>${row.cells.map(c => `<td>${e(c)}</td>`).join("")}${data.totalHeaders
                    .map(() => "<td></td>")
                    .join("")}</tr>`,
        )
        .join("");

    return `<!DOCTYPE html><html lang="${e(data.lang)}"><head><meta charset="utf-8"><title>${e(data.title)}</title><style>${STYLE}</style></head><body><h1>${e(
        data.title,
    )}</h1><table><thead><tr><th class="name">${e(data.staffHeader)}</th>${head}${totalHead}</tr></thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table><p class="legend">${e(
        data.legend,
    )}</p></body></html>`;
}

/**
 * 丟進隱藏 iframe 列印：不開新視窗（會被擋），也不會印到網站本身的 header 與按鈕。
 * 回傳 false = 這個環境拿不到 iframe 的 document，呼叫端要提示改用別的方式。
 */
export function printHtml(html: string): boolean {
    const frame = document.createElement("iframe");
    frame.style.position = "fixed";
    frame.style.width = "0";
    frame.style.height = "0";
    frame.style.border = "0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (!doc || !frame.contentWindow) {
        frame.remove();
        return false;
    }
    doc.open();
    doc.write(html);
    doc.close();
    frame.contentWindow.focus();
    frame.contentWindow.print();
    // print() 在多數瀏覽器會等對話框關掉才返回；保險起見延後移除
    setTimeout(() => frame.remove(), 60_000);
    return true;
}
