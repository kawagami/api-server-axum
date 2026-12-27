import { expect, test } from "./fixtures";

const skill = (id: number, num: number) => ({ id, num, priority: 1, name: `技能${num}`, coolDown: Array(10).fill(7), functions: [] });
const servant = (id: number, name: string) => ({
    id, collectionNo: id, name, type: "normal", className: "saber", attribute: "earth", rarity: 5, lvMax: 90, traits: [],
    atkGrowth: Array(120).fill(10000), skills: [1, 2, 3].map((n) => skill(n, n)), classPassive: [], appendPassive: [],
    noblePhantasms: [{
        id: 1, num: 1, priority: 1, name: "寶具", card: "2", individuality: [], npDistribution: [100],
        npGain: { np: Array(5).fill(86) }, functions: [],
    }],
});
const equip = { id: 9, collectionNo: 9, name: "測試禮裝", rarity: 5, lvMax: 100, atkGrowth: Array(100).fill(500), skills: [] };

test("從者或禮裝其中一筆載入失敗：只影響那一格，可以重試或移除", async ({ page }) => {
    let broken = true;
    await page.route("https://api.atlasacademy.io/**", (route) => {
        const { pathname } = new URL(route.request().url());
        const reply = (status: number, json: unknown) =>
            route.fulfill({ status, json, headers: { "access-control-allow-origin": "*" } });
        if (pathname === "/info") return reply(200, { TW: { hash: "e2e" }, JP: { hash: "e2e" } });
        if (pathname.endsWith("/nice_mystic_code.json")) return reply(200, []);
        if (pathname.startsWith("/export/")) return reply(200, {});
        if (pathname.endsWith("/servant/1")) return reply(200, servant(1, "好從者"));
        if (pathname.endsWith("/servant/2") && !broken) return reply(200, servant(2, "壞從者"));
        if (pathname.endsWith("/equip/9") && !broken) return reply(200, equip);
        // 3 號從者兩服都沒有
        return reply(pathname.endsWith("/servant/3") ? 404 : 500, {});
    });
    await page.addInitScript(() => localStorage.setItem("fgo-planner:v1", JSON.stringify({
        slots: [{ svtId: 1, cfg: { ceId: 9 } }, { svtId: 2, cfg: {} }, { svtId: 3, cfg: {} }],
    })));
    await page.goto("/zh-TW/tools/fgo");

    const slot = (n: number) => page.getByRole("alert", { name: `第 ${n} 位` });
    await expect(page.getByText("好從者").first()).toBeVisible();
    await expect(slot(2)).toContainText("這位從者載入失敗");
    await expect(slot(3)).toContainText("這位從者載入失敗");
    await expect(page.getByText("禮裝載入失敗，目前的計算不含這張。")).toBeVisible();

    broken = false;
    await slot(2).getByRole("button", { name: "重試" }).click();
    await expect(page.getByText("壞從者").first()).toBeVisible();
    await expect(page.getByText("測試禮裝").first()).toBeVisible();
    await expect(page.getByText("禮裝載入失敗，目前的計算不含這張。")).toHaveCount(0);

    await slot(3).getByRole("button", { name: "移除" }).click();
    await expect(slot(3)).toHaveCount(0);
    await expect(page.getByText("好從者").first()).toBeVisible();
});
