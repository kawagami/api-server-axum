import { describe, expect, it } from "vitest";
import { splitDateRange } from "./date-range";

describe("splitDateRange", () => {
    it("剛好上限是一段，多一天就兩段，頭尾相接不重疊", () => {
        expect(splitDateRange("2026-01-01", "2026-04-02", 92)).toEqual([{ from: "2026-01-01", to: "2026-04-02" }]);
        expect(splitDateRange("2025-12-31", "2026-04-02", 92)).toEqual([
            { from: "2026-01-01", to: "2026-04-02" },
            { from: "2025-12-31", to: "2025-12-31" },
        ]);
    });

    it("同一天是一段，顛倒的區間是空的", () => {
        expect(splitDateRange("2026-04-02", "2026-04-02", 92)).toEqual([{ from: "2026-04-02", to: "2026-04-02" }]);
        expect(splitDateRange("2026-04-03", "2026-04-02", 92)).toEqual([]);
    });
});
