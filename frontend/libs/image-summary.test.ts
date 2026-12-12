import { describe, expect, it } from "vitest";
import { applyImageToSummary } from "./image-summary";

const base = { total: 3, total_bytes: 300, active: 2, unused: 1, unused_bytes: 100 };

describe("applyImageToSummary", () => {
    it("上傳的新圖（unused）算進總數與未使用", () => {
        expect(applyImageToSummary(base, { status: "unused", size_bytes: 50 }, 1))
            .toEqual({ total: 4, total_bytes: 350, active: 2, unused: 2, unused_bytes: 150 });
    });

    it("刪掉使用中的圖只扣總數與使用中", () => {
        expect(applyImageToSummary(base, { status: "active", size_bytes: 120 }, -1))
            .toEqual({ total: 2, total_bytes: 180, active: 1, unused: 1, unused_bytes: 100 });
    });

    it("size_bytes 為 null 只動張數", () => {
        expect(applyImageToSummary(base, { status: "unused", size_bytes: null }, -1))
            .toEqual({ total: 2, total_bytes: 300, active: 2, unused: 0, unused_bytes: 100 });
    });
});
