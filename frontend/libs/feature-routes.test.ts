import { describe, expect, it } from "vitest";
import { requiredFeatures } from "./feature-routes";
import { GAMES, MEMBER_LINKS, TOOLS } from "./site-nav";
import { HOME_FEATURES } from "./home-features";

describe("requiredFeatures", () => {
    it("和導航、首頁卡片的 feature 欄一致", () => {
        for (const item of [...TOOLS, ...GAMES, ...MEMBER_LINKS, ...HOME_FEATURES]) {
            const need = requiredFeatures(item.href);
            if (item.feature) expect(need, item.href).toContain(item.feature);
            else expect(need, item.href).toBeNull();
        }
    });

    it("比對路徑段而不是字串前綴", () => {
        expect(requiredFeatures("/vocab-ja")).toEqual(["vocab"]);
        expect(requiredFeatures("/blogs/author/阿明")).toEqual(["blog"]);
        expect(requiredFeatures("/blogsx")).toBeNull();
        expect(requiredFeatures("/")).toBeNull();
        expect(requiredFeatures("/about")).toBeNull();
    });

    it("工具首頁只要工具或排班任一個開著", () => {
        expect(requiredFeatures("/tools")).toEqual(["tools", "roster"]);
        expect(requiredFeatures("/tools/roster")).toEqual(["roster"]);
        expect(requiredFeatures("/tools/roster/x")).toEqual(["roster"]);
        expect(requiredFeatures("/tools/fgo")).toEqual(["tools"]);
    });
});
