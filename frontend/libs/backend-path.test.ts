import { describe, expect, it } from "vitest";
import { assertApiPath, path, withQuery } from "./backend-path";

describe("path", () => {
    it("插值一律 encodeURIComponent", () => {
        expect(path`/blogs/${"abc"}/comments`).toBe("/blogs/abc/comments");
        expect(path`/admin/users/${3}/roles`).toBe("/admin/users/3/roles");
        expect(path`/blogs/${"x?admin=1"}`).toBe("/blogs/x%3Fadmin%3D1");
        expect(path`/blogs/${"a/b"}`).toBe("/blogs/a%2Fb");
        expect(path`/admin/logs/request/${"a#b c"}`).toBe("/admin/logs/request/a%23b%20c");
    });

    it("拒絕 . / .. / 空字串（fetch 會把 . 和 .. 正規化成別的端點）", () => {
        expect(() => path`/blogs/${".."}`).toThrow();
        expect(() => path`/blogs/${"."}`).toThrow();
        expect(() => path`/blogs/${""}`).toThrow();
        // 夾在別的字元裡的點不受影響
        expect(path`/blogs/${"..x"}`).toBe("/blogs/..x");
    });

    it("不是 / 開頭的路徑丟錯", () => {
        expect(() => path`${"evil.com"}/x`).toThrow();
    });
});

describe("assertApiPath", () => {
    it("只收站內相對路徑", () => {
        expect(assertApiPath("/blogs")).toBe("/blogs");
        expect(() => assertApiPath("blogs")).toThrow();
        expect(() => assertApiPath("//evil.com/x")).toThrow();
        expect(() => assertApiPath("http://evil.com/x")).toThrow();
        expect(() => assertApiPath("/x?next=http://evil.com")).toThrow();
    });
});

describe("withQuery", () => {
    it("略過 null / undefined / 空字串，0 與 false 照送", () => {
        expect(withQuery("/x", { a: "1", b: null, c: undefined, d: "", e: 0, f: false })).toBe("/x?a=1&e=0&f=false");
    });

    it("沒有可送的參數就不加 ?", () => {
        expect(withQuery("/x", { a: undefined })).toBe("/x");
        expect(withQuery("/x")).toBe("/x");
    });

    it("值會被 encode、保留給定順序", () => {
        expect(withQuery("/blogs", { page: 1, tag: "C++ & Rust" })).toBe("/blogs?page=1&tag=C%2B%2B+%26+Rust");
    });

    it("路徑已帶 query 時用 & 接", () => {
        expect(withQuery("/x?a=1", { b: 2 })).toBe("/x?a=1&b=2");
    });
});
