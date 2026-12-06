import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "./safe-redirect";

const BASE = "https://kawa.homes";

describe("safeRedirectPath", () => {
    it("收站內路徑（含 query / hash）", () => {
        expect(safeRedirectPath("/admin/blogs?page=2#top", "/admin")).toBe("/admin/blogs?page=2#top");
        expect(safeRedirectPath("/", "/admin")).toBe("/");
    });

    it("空值與非 / 開頭退回預設", () => {
        expect(safeRedirectPath(null, "/admin")).toBe("/admin");
        expect(safeRedirectPath(undefined, "/admin")).toBe("/admin");
        expect(safeRedirectPath("", "/admin")).toBe("/admin");
        expect(safeRedirectPath("https://evil.com", "/admin")).toBe("/admin");
        expect(safeRedirectPath("javascript:alert(1)", "/admin")).toBe("/admin");
    });

    it("擋下會被瀏覽器解析成外站的寫法", () => {
        for (const raw of ["//evil.com", "/\\evil.com", "/\t/evil.com", "/\n/evil.com", "/\r/evil.com"]) {
            // 先確認這些輸入真的會跳到外站（測試本身的前提），再確認被擋
            expect(new URL(raw, BASE).host).not.toBe("kawa.homes");
            expect(safeRedirectPath(raw, "/admin")).toBe("/admin");
        }
    });

    it("通過的值解析後一定還在本站", () => {
        for (const raw of ["/a", "/a//b", "/a\\b", "/%2F%2Fevil.com", "/.//evil.com"]) {
            const out = safeRedirectPath(raw, "/admin");
            expect(new URL(out, BASE).host).toBe("kawa.homes");
        }
    });
});
