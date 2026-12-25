import { describe, expect, it } from "vitest";
import { rehypeBlogTidy } from "./blog-markdown";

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
