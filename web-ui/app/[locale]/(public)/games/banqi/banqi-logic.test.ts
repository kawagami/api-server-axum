import { describe, expect, it } from "vitest";
import { applyFlip, banqiMoveNote, initialBoard } from "./banqi-logic";

describe("banqiMoveNote", () => {
    const board = applyFlip(applyFlip(initialBoard(), [2, 1], "black", "rook"), [6, 0], "red", "cannon");

    it("移動寫畫面方向箭頭（row 0 在下）", () => {
        expect(banqiMoveNote(board, [2, 1], [2, 2], null)).toBe("車↑");
        expect(banqiMoveNote(board, [2, 1], [2, 0], null)).toBe("車↓");
        expect(banqiMoveNote(board, [2, 1], [3, 1], null)).toBe("車→");
        expect(banqiMoveNote(board, [2, 1], [1, 1], null)).toBe("車←");
    });

    it("吃子寫被吃的子", () => {
        expect(banqiMoveNote(board, [6, 0], [6, 3], { color: "black", kind: "horse" })).toBe("炮×馬");
    });

    it("起點是未翻開或空格回 null", () => {
        expect(banqiMoveNote(board, [0, 0], [0, 1], null)).toBeNull();
    });
});
