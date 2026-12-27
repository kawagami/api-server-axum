import { describe, expect, it } from "vitest";
import { dareHash, parseDare } from "./link";
import { parseRecord } from "./record";

describe("薪水小偷的挑戰連結", () => {
    it("做出來的連結讀得回同一天與分數", () => {
        const dare = { seed: 2147483647, score: 1234 };
        expect(parseDare(dareHash(dare))).toEqual(dare);
    });
    it.each(["", "#", "#d=1", "#d=a.b", "#d=1.2.3", "#d=-1.5", "#d=1.9999999"])("看不懂的（%s）當作沒有挑戰", (hash) => {
        expect(parseDare(hash)).toBeNull();
    });
});

describe("薪水小偷的本機紀錄", () => {
    it("讀得回存過的值", () => {
        expect(parseRecord('{"best":1200,"salary":38000}')).toEqual({ best: 1200, salary: 38000 });
    });
    it.each([null, "", "壞掉", "[]", "3", '{"best":"x","salary":-1}'])("壞掉的內容（%s）當作沒有", (raw) => {
        expect(parseRecord(raw)).toEqual({ best: 0, salary: 0 });
    });
});
