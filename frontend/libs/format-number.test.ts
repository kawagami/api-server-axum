import { describe, expect, it } from "vitest";
import { formatInt, formatSignedInt, formatSignedPct } from "./format-number";

describe("formatInt", () => {
    it("四捨五入到整數並加千分位", () => {
        expect(formatInt(1234567.6, "zh-TW")).toBe("1,234,568");
        expect(formatInt(-1234.4, "en")).toBe("-1,234");
    });

    it("跟著 locale 走，不吃執行環境的預設語系", () => {
        expect(formatInt(1234, "de-DE")).toBe("1.234");
    });
});

describe("formatSignedInt", () => {
    it("正數與 0 帶 +，負數沿用 -", () => {
        expect(formatSignedInt(1234, "ja")).toBe("+1,234");
        expect(formatSignedInt(0, "ja")).toBe("+0");
        expect(formatSignedInt(-1234, "ja")).toBe("-1,234");
    });
});

describe("formatSignedPct", () => {
    it("固定兩位小數並帶正負號", () => {
        expect(formatSignedPct(1.234)).toBe("+1.23%");
        expect(formatSignedPct(0)).toBe("+0.00%");
        expect(formatSignedPct(-0.5)).toBe("-0.50%");
    });
});
