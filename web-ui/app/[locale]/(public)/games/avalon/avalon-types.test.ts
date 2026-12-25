import { describe, expect, it } from "vitest";
import { minPlayersFor } from "./avalon-types";

// 對照 backend avalon/roles.rs：壞人數 5–6 人 2、7–9 人 3、10 人 4；
// 特殊壞人 = 刺客 + 莫甘娜 + 選用的莫德雷 / 奧伯倫，超過壞人數就回 too_many_special_evil
const EVIL_COUNT: Record<number, number> = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4 };
const fits = (n: number, mordred: boolean, oberon: boolean) => 2 + Number(mordred) + Number(oberon) <= EVIL_COUNT[n];

describe("minPlayersFor", () => {
    it("回傳值就是後端能開局的最少人數", () => {
        for (const mordred of [false, true]) for (const oberon of [false, true]) {
            const min = minPlayersFor({ mordred, oberon });
            for (let n = 5; n <= 10; n++) expect(fits(n, mordred, oberon)).toBe(n >= min);
        }
    });

    it("沒有選項時是 5 人", () => {
        expect(minPlayersFor(undefined)).toBe(5);
        expect(minPlayersFor({})).toBe(5);
    });
});
