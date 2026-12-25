import { describe, expect, it } from "vitest";
import { resolveEnabledFeatures } from "./enabled-features";

describe("resolveEnabledFeatures", () => {
    it("後端下發的陣列照用，非字串項目丟掉", () => {
        expect(resolveEnabledFeatures(["blog", "tools", 3])).toEqual(["blog", "tools"]);
        expect(resolveEnabledFeatures([])).toEqual([]);
    });

    it('"all"、缺值、壞值一律全開（null）', () => {
        expect(resolveEnabledFeatures("all")).toBeNull();
        expect(resolveEnabledFeatures(undefined)).toBeNull();
        expect(resolveEnabledFeatures("壞掉的值")).toBeNull();
        expect(resolveEnabledFeatures({ blog: true })).toBeNull();
    });
});
