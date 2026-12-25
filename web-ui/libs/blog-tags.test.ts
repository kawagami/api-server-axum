import { describe, expect, it } from "vitest";
import { nameTags } from "./blog-tags";
import type { BlogTag } from "@/types";

const TAGS: BlogTag[] = [
    { slug: "economy", labels: { "zh-TW": "經濟", en: "Economy", ja: "経済" } },
    { slug: "fgo", labels: { "zh-TW": "FGO" } },
];

describe("nameTags", () => {
    it("用該語系的名稱，沒有翻譯退回中文，查不到就顯示代號", () => {
        expect(nameTags(["fgo", "economy", "new"], TAGS, "en")).toEqual([
            { slug: "fgo", name: "FGO" },
            { slug: "economy", name: "Economy" },
            { slug: "new", name: "new" },
        ]);
        expect(nameTags(["economy"], TAGS, "zh-TW")[0].name).toBe("經濟");
    });
});
