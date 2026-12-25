import { describe, expect, it } from "vitest";
import { buildPrintHtml, escapeHtml, textWidth } from "./print";

describe("buildPrintHtml", () => {
    it("姓名、標題都會跳脫，不會變成 HTML", () => {
        expect(escapeHtml(`<b>"王"&'李'</b>`)).toBe("&lt;b&gt;&quot;王&quot;&amp;&#39;李&#39;&lt;/b&gt;");
        const html = buildPrintHtml({
            lang: "zh-TW",
            title: "<script>alert(1)</script>",
            staffHeader: "姓名",
            columns: [{ day: "1", weekday: "五", holiday: false }, { day: "2", weekday: "六", holiday: true }],
            rows: [{ name: "<img src=x>", cells: ["D", "休"], totals: ["1", "1"] }],
            totalHeaders: ["D", "休"],
            footer: [{ label: "D", cells: ["1/1", "0/1"] }],
            legend: "D 白班",
        });
        expect(html).not.toContain("<script>");
        expect(html).not.toContain("<img");
        expect(html).toContain("&lt;img src=x&gt;");
    });

    it("假日欄整欄標色、每列有統計欄", () => {
        const html = buildPrintHtml({
            lang: "zh-TW",
            title: "2027年1月 班表",
            staffHeader: "姓名",
            columns: [{ day: "1", weekday: "五", holiday: false }, { day: "2", weekday: "六", holiday: true }],
            rows: [{ name: "王", cells: ["D", "休"], totals: ["1", "1"] }],
            totalHeaders: ["D", "休"],
            footer: [],
            legend: "",
        });
        expect(html).toContain('<td class="holiday">休</td>');
        expect(html).toContain('<td class="">D</td>');
        expect((html.match(/class="total"/g) ?? []).length).toBe(4);
    });

    it("字多的代碼縮小，不會被欄寬切掉", () => {
        expect(["D", "休", "Off", "白班A"].map(textWidth)).toEqual([0.5, 1, 1.5, 2.5]);
        const cells = ["休", "Off", "白班", "白班A"];
        const html = buildPrintHtml({
            lang: "zh-TW",
            title: "",
            staffHeader: "",
            columns: cells.map(day => ({ day, weekday: "", holiday: false })),
            rows: [{ name: "王", cells, totals: [] }],
            totalHeaders: ["白班A"],
            footer: [],
            legend: "",
        });
        expect(html).toContain('<td class="">休</td><td class="">Off</td><td class="" style="font-size:9pt">白班</td><td class="" style="font-size:7.2pt">白班A</td>');
        expect(html).toContain('<th class="total" style="font-size:7.2pt">白班A</th>');
    });
});
