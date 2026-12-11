import { describe, expect, it } from "vitest";
import { countImages, extractHeadings, readingMinutes, rehypeBlogTidy, tocHeadings } from "./blog-markdown";

describe("tocHeadings", () => {
    it("drops the title h1 and treats later h1 as h2", () => {
        const hs = extractHeadings("# 谷關一日遊\n\n# 圖片紀錄\n\n## 午餐\n");
        expect(tocHeadings(hs).map((h) => [h.level, h.text])).toEqual([
            [2, "圖片紀錄"],
            [2, "午餐"],
        ]);
    });

    it("keeps everything when the first heading is not h1", () => {
        const hs = extractHeadings("## 起因\n\n### 細節\n");
        expect(tocHeadings(hs)).toEqual(hs);
    });
});

describe("rehypeBlogTidy", () => {
    const el = (tagName: string, properties: Record<string, unknown> = {}, children: unknown[] = []) => ({ type: "element", tagName, properties, children });

    it("demotes later h1 and fills generic image alt with title + index", () => {
        const tree = {
            type: "root",
            children: [
                el("h1"),
                el("h1"),
                el("p", {}, [el("img", { alt: "image", src: "a" }), el("img", { alt: "", src: "b" }), el("img", { alt: "湯麵", src: "c" })]),
            ],
        };
        rehypeBlogTidy({ title: "谷關一日遊" })(tree as never);
        const [h1, h2, p] = tree.children as ReturnType<typeof el>[];
        expect([h1.tagName, h2.tagName]).toEqual(["h1", "h2"]);
        expect((p.children as ReturnType<typeof el>[]).map((i) => i.properties.alt)).toEqual(["谷關一日遊 1", "谷關一日遊 2", "湯麵"]);
    });
});

describe("readingMinutes", () => {
    it("returns null for photo posts with almost no text", () => {
        const md = "# 咖啡店\n* [google map](https://maps.app.goo.gl/x)\n\n# 圖片紀錄\n" + "![image](https://m/a.webp)\n".repeat(20);
        expect(readingMinutes(md)).toBeNull();
    });

    it("counts CJK characters at 400 per minute, rounding up", () => {
        expect(readingMinutes("字".repeat(400))).toBe(1);
        expect(readingMinutes("字".repeat(401))).toBe(2);
    });

    it("counts English words at 200 per minute and ignores link URLs", () => {
        const md = "word ".repeat(300) + "[link](https://very.long/url/that/should/not/count)";
        expect(readingMinutes(md)).toBe(2);
    });
});

describe("countImages", () => {
    it("counts markdown images including external ones", () => {
        expect(countImages("![a](https://m/a.webp)\n文字 ![](https://x/b.png) [連結](https://c)")).toBe(2);
        expect(countImages("沒有圖")).toBe(0);
    });
});
