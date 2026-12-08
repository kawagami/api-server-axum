import { describe, expect, it } from "vitest";
import { activeNavHref, adminNavGroups } from "./nav";

describe("activeNavHref", () => {
    it("巢狀選單項取最長匹配", () => {
        expect(activeNavHref(adminNavGroups, "/admin/torrents/search")).toBe("/admin/torrents/search");
        expect(activeNavHref(adminNavGroups, "/admin/torrents")).toBe("/admin/torrents");
    });

    it("子路徑歸到所屬選單項，整段比對", () => {
        expect(activeNavHref(adminNavGroups, "/admin/blogs/123")).toBe("/admin/blogs");
        expect(activeNavHref(adminNavGroups, "/admin/torrentsX")).toBeNull();
        expect(activeNavHref(adminNavGroups, "/admin")).toBeNull();
    });
});
