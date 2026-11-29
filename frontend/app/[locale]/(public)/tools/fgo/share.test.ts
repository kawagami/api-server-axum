import { describe, expect, it } from "vitest";
import { decodePlanner, encodePlanner, readShareHash } from "./share";
import { emptyPlanner } from "./planner-model";

function samplePlanner() {
    const p = emptyPlanner();
    p.slots[0] = {
        svtId: 604200,
        cfg: { level: 0, npLevel: 2, skillLevels: [10, 10, 10], appendNp: 0, appendAntiClass: 10, appendCd: 0, fou: 1000, ceId: 9400340, ceLevel: 0, ceMlb: true, support: false },
    };
    p.waves = [[{ className: "beastII", attribute: "earth", hp: 123456, tdRate: 1200, traits: [104, 201, 2019], name: "ラミアＡ", face: "https://static.atlasacademy.io/JP/Enemys/99422001.png" }]];
    p.quest = { id: 93030701, phase: 3, name: "不為人知的邊境", region: "JP", truncated: [] };
    p.turns = [{ skills: [{ kind: "skill", unit: 0, skill: 1, ally: 0 }], nps: [0], enemyTarget: 0 }];
    return p;
}

describe("share", () => {
    it("壓縮編碼來回不變，且比原始 JSON 短", async () => {
        const p = samplePlanner();
        const code = await encodePlanner(p);
        expect(code.startsWith("1.")).toBe(true);
        expect(code).toMatch(/^1\.[A-Za-z0-9_-]+$/);
        expect(code.length).toBeLessThan(JSON.stringify(p).length);
        expect(await decodePlanner(code)).toEqual(JSON.parse(JSON.stringify(p)));
    });

    it("未壓縮格式也讀得懂", async () => {
        const p = samplePlanner();
        const raw = Buffer.from(JSON.stringify(p)).toString("base64url");
        expect(await decodePlanner(`0.${raw}`)).toEqual(JSON.parse(JSON.stringify(p)));
    });

    it("壞資料回 null", async () => {
        expect(await decodePlanner("garbage")).toBeNull();
        expect(await decodePlanner("1.!!!")).toBeNull();
        expect(await decodePlanner("9.AAAA")).toBeNull();
        expect(await decodePlanner(`0.${Buffer.from("not json").toString("base64url")}`)).toBeNull();
    });

    it("解壓後超過上限（壓縮炸彈）回 null", async () => {
        const huge = JSON.stringify({ slots: [], pad: "x".repeat(200_000) });
        const stream = new Blob([huge]).stream().pipeThrough(new CompressionStream("deflate-raw"));
        const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        expect(bytes.length).toBeLessThan(2000);
        expect(await decodePlanner(`1.${Buffer.from(bytes).toString("base64url")}`)).toBeNull();
    });

    it("分享連結裡的外部圖片網址會被丟掉", async () => {
        const p = samplePlanner();
        p.waves[0][0].face = "https://evil.example/pixel.png";
        const decoded = await decodePlanner(await encodePlanner(p));
        expect(decoded?.waves[0][0].face).toBeUndefined();
    });

    it("readShareHash", () => {
        expect(readShareHash("#p=1.abc")).toBe("1.abc");
        expect(readShareHash("#other=1")).toBeNull();
        expect(readShareHash("")).toBeNull();
    });
});
