import { describe, expect, it, vi } from "vitest";
import { BLOG_EXISTS_TTL_MS, blogIdFromPath, createBlogExistenceChecker } from "./blog-existence";

const ID = "2fa4f470-b677-4f13-b8ae-8684faa86bb0";
const LOCALES = ["zh-TW", "ja", "en"];

describe("blogIdFromPath", () => {
    it("matches only the single-post route", () => {
        expect(blogIdFromPath(`/zh-TW/blogs/${ID}`, LOCALES)).toBe(ID);
        expect(blogIdFromPath(`/en/blogs/${ID}/`, LOCALES)).toBe(ID);
        expect(blogIdFromPath("/zh-TW/blogs", LOCALES)).toBeNull();
        expect(blogIdFromPath("/zh-TW/blogs/author", LOCALES)).toBeNull();
        expect(blogIdFromPath("/zh-TW/blogs/author/kawa", LOCALES)).toBeNull();
        expect(blogIdFromPath(`/fr/blogs/${ID}`, LOCALES)).toBeNull();
        expect(blogIdFromPath(`/admin/blogs/${ID}`, LOCALES)).toBeNull();
    });
});

describe("createBlogExistenceChecker", () => {
    it("rejects non-UUID ids without calling the backend", async () => {
        const head = vi.fn(async () => 200);
        const check = createBlogExistenceChecker({ head });
        expect(await check("not-a-uuid")).toBe(false);
        expect(head).not.toHaveBeenCalled();
    });

    it("404 / 400 from backend means missing; 2xx is cached until TTL", async () => {
        let t = 0;
        const head = vi.fn(async (id: string) => (id.startsWith("0000") ? 404 : 200));
        const check = createBlogExistenceChecker({ head, now: () => t });
        expect(await check("00000000-0000-0000-0000-000000000000")).toBe(false);
        expect(await check(ID)).toBe(true);
        expect(await check(ID.toUpperCase())).toBe(true);
        expect(head).toHaveBeenCalledTimes(2);
        t = BLOG_EXISTS_TTL_MS + 1;
        expect(await check(ID)).toBe(true);
        expect(head).toHaveBeenCalledTimes(3);
    });

    it("fails open on errors, timeouts and rate limits", async () => {
        const check = createBlogExistenceChecker({ head: async () => { throw new Error("timeout"); } });
        expect(await check(ID)).toBe(true);
        const limited = createBlogExistenceChecker({ head: async () => 429 });
        expect(await limited(ID)).toBe(true);
    });
});
