import { describe, expect, it } from "vitest";
import { parseRecord } from "./record";

describe("荒原守夜的本機紀錄", () => {
    it("讀得回存過的值", () => {
        expect(parseRecord('{"best":1200,"sensitivity":0.8}')).toEqual({ best: 1200, sensitivity: 0.8 });
    });
    it.each([null, "", "壞掉", "[]", "3", '{"best":"x","sensitivity":99}'])("壞掉的內容（%s）當作沒有", (raw) => {
        expect(parseRecord(raw)).toEqual({ best: 0, sensitivity: 1 });
    });
});
