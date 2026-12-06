import { describe, expect, it } from "vitest";
import { applyMove, initialBoard, key, xiangqiNotation, type Board } from "./chess-logic";

describe("xiangqiNotation", () => {
    it("開局常見走法", () => {
        const b = initialBoard();
        expect(xiangqiNotation(b, [7, 2], [4, 2])).toBe("炮二平五"); // 紅右炮（紅方視角 col 7 = 第二路）到中路
        expect(xiangqiNotation(b, [1, 2], [4, 2])).toBe("炮八平五");
        expect(xiangqiNotation(b, [7, 9], [6, 7])).toBe("馬８進７"); // 黑右馬（黑方視角 col 7 = 第 8 路）
        expect(xiangqiNotation(b, [1, 0], [2, 2])).toBe("傌八進七");
        expect(xiangqiNotation(b, [0, 0], [0, 1])).toBe("俥九進一");
        expect(xiangqiNotation(b, [6, 3], [6, 4])).toBe("兵三進一");
        expect(xiangqiNotation(b, [2, 0], [4, 2])).toBe("相七進五");
        expect(xiangqiNotation(b, [4, 9], [4, 8])).toBe("將５進１"); // 黑將往下＝往前
    });

    it("退與斜走的子寫目標路數", () => {
        let b = initialBoard();
        b = applyMove(b, [1, 0], [2, 2]);
        expect(xiangqiNotation(b, [2, 2], [1, 0])).toBe("傌七退八");
        expect(xiangqiNotation(b, [7, 2], [7, 0])).toBe("炮二退二");
    });

    it("同一路兩個同種子用前後", () => {
        const b: Board = new Map([
            [key(4, 5), { side: "red", type: "chariot" }],
            [key(4, 2), { side: "red", type: "chariot" }],
            [key(3, 6), { side: "black", type: "cannon" }],
            [key(3, 8), { side: "black", type: "cannon" }],
        ]);
        expect(xiangqiNotation(b, [4, 5], [4, 7])).toBe("前俥進二");
        expect(xiangqiNotation(b, [4, 2], [0, 2])).toBe("後俥平九");
        // 黑方往下是前：row 6 比 row 8 前
        expect(xiangqiNotation(b, [3, 6], [3, 4])).toBe("前砲進２");
        expect(xiangqiNotation(b, [3, 8], [5, 8])).toBe("後砲平６");
    });

    it("三個同路兵用前中後", () => {
        const b: Board = new Map([
            [key(2, 5), { side: "red", type: "soldier" }],
            [key(2, 6), { side: "red", type: "soldier" }],
            [key(2, 7), { side: "red", type: "soldier" }],
        ]);
        expect(xiangqiNotation(b, [2, 6], [3, 6])).toBe("中兵平六");
        expect(xiangqiNotation(b, [2, 7], [2, 8])).toBe("前兵進一");
    });

    it("起點沒有子回 null", () => {
        expect(xiangqiNotation(initialBoard(), [4, 4], [4, 5])).toBeNull();
    });
});
