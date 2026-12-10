import { describe, expect, it } from "vitest";
import { addMissed, dailyGrid, dailyShareText, markRedeemed } from "./model";

describe("本局錯字", () => {
    it("同一個字只記一次", () => {
        let list = addMissed([], { word: "price", reading: null, meaning: "價格" });
        list = addMissed(list, { word: "price", reading: null, meaning: "價格" });
        expect(list).toHaveLength(1);
        expect(list[0].redeemed).toBe(false);
    });

    it("回頭答對標成已扳回,其他字不動", () => {
        let list = addMissed([], { word: "a", reading: null, meaning: "甲" });
        list = addMissed(list, { word: "b", reading: null, meaning: "乙" });
        list = markRedeemed(list, "b");
        expect(list.map(m => m.redeemed)).toEqual([false, true]);
    });

    it("沒有表記的不記", () => {
        expect(addMissed([], { word: "", reading: null, meaning: null })).toEqual([]);
    });
});

describe("每日挑戰分享", () => {
    it("每 10 格換行", () => {
        const g = dailyGrid("1".repeat(9) + "0" + "11");
        expect(g.split("\n")).toEqual(["🟩".repeat(9) + "🟥", "🟩🟩"]);
    });

    it("組出標題、格子、連結三段", () => {
        expect(dailyShareText("標題", "10", "https://x")).toBe("標題\n🟩🟥\nhttps://x");
    });
});
