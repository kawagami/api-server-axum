import { describe, expect, it } from "vitest";
import { formatSiteDate, taipeiDate } from "./public-datetime";

// 2026-12-13 16:30 UTC = 台北 2026-12-14 00:30（跨日，時區沒釘死就會錯一天）
const CROSSES_MIDNIGHT = "2026-12-13T16:30:00Z";

describe("taipeiDate", () => {
    it("用台北時區算日期", () => {
        expect(taipeiDate(CROSSES_MIDNIGHT)).toBe("2026-12-14");
        expect(taipeiDate(new Date("2026-12-13T15:59:59Z"))).toBe("2026-12-13");
    });
});

describe("formatSiteDate", () => {
    it("時區一律台北，不吃 options 以外的預設", () => {
        expect(formatSiteDate(CROSSES_MIDNIGHT, "en-US", { year: "numeric", month: "2-digit", day: "2-digit" }))
            .toBe("12/14/2026");
    });

    it("輸出不含特殊空白（避免預先產生的 HTML 與瀏覽器不一致）", () => {
        const s = formatSiteDate(CROSSES_MIDNIGHT, "en-US", { hour: "numeric", minute: "2-digit" });
        expect(s).not.toMatch(/[   ]/);
        expect(s).toBe("12:30 AM");
    });
});
