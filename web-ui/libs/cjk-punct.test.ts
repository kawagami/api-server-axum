import { describe, expect, it } from "vitest";
import { cjkPunct } from "./cjk-punct";

describe("cjkPunct", () => {
    it("converts punctuation next to CJK", () => {
        expect(cjkPunct("週;星期(計數)")).toBe("週；星期（計數）");
        expect(cjkPunct("知道(尊敬語)")).toBe("知道（尊敬語）");
        expect(cjkPunct("好,很好!")).toBe("好，很好！");
    });

    it("leaves latin-only parts alone", () => {
        expect(cjkPunct("JMdict(EDRDG)")).toBe("JMdict(EDRDG)");
        expect(cjkPunct("a;b (c)")).toBe("a;b (c)");
        expect(cjkPunct("脈搏、脈動")).toBe("脈搏、脈動");
    });
});
