import { describe, expect, it } from "vitest";
import { formatInt } from "./format-number";

describe("formatInt", () => {
    it("四捨五入到整數並加千分位", () => {
        expect(formatInt(1234567.6, "zh-TW")).toBe("1,234,568");
        expect(formatInt(-1234.4, "en")).toBe("-1,234");
    });

    it("跟著 locale 走，不吃執行環境的預設語系", () => {
        expect(formatInt(1234, "de-DE")).toBe("1.234");
    });
});
