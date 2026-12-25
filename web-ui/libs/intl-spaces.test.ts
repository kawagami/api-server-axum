import { describe, expect, it } from "vitest";
import { dateWithWeekday, plainSpaces } from "./intl-spaces";

describe("plainSpaces", () => {
    it("turns thin / narrow no-break spaces into plain spaces", () => {
        expect(plainSpaces("2026/11/29 下午02:37")).toBe("2026/11/29 下午02:37");
        expect(plainSpaces("2:37 PM")).toBe("2:37 PM");
    });
});

describe("dateWithWeekday", () => {
    const noon = new Date("2026-12-03T12:00:00+08:00");
    it("joins date and weekday with a fixed separator", () => {
        expect(dateWithWeekday("zh-TW", noon, { month: "long", day: "numeric" })).toBe("12月3日（週四）");
        expect(dateWithWeekday("ja", noon, { month: "numeric", day: "numeric" })).toBe("12/3（木）");
        expect(dateWithWeekday("en", noon, { month: "long", day: "numeric" })).toBe("December 3 (Thu)");
    });
});
