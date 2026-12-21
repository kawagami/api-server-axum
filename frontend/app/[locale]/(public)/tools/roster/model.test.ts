import { describe, expect, it } from "vitest";
import { checkRoster, OFF, solve } from "./engine";
import {
    applySolution,
    autoOffTarget,
    buildProblem,
    clearUnlocked,
    emptySave,
    emptySheet,
    gridOf,
    isHoliday,
    monthDays,
    nextMonth,
    OFF_ID,
    paintCell,
    parseNames,
    parseSave,
    type RosterSave,
} from "./model";

function withStaff(count: number, month = "2027-01"): RosterSave {
    const save = emptySave(month);
    save.staff = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `放射師${i}`, offTarget: null, denied: [] }));
    return save;
}

describe("parseNames", () => {
    it("逗號、頓號、換行都能分隔，空白不拆、去重複", () => {
        expect(parseNames("王小明，李大華、陳 一\n王小明;  ")).toEqual(["王小明", "李大華", "陳 一"]);
    });
});

describe("月份", () => {
    it("下個月與天數", () => {
        expect(nextMonth("2026-12-21")).toBe("2027-01");
        expect(nextMonth("2027-01-31")).toBe("2027-02");
        expect(monthDays("2027-02")).toBe(28);
        expect(monthDays("2028-02")).toBe(29);
        expect(monthDays("2027-01")).toBe(31);
    });

    it("週末是假日，可以手動改", () => {
        // 2027-01-01 是星期五
        expect(isHoliday(undefined, "2027-01", 0)).toBe(false);
        expect(isHoliday(undefined, "2027-01", 1)).toBe(true);
        expect(isHoliday(undefined, "2027-01", 2)).toBe(true);
        const sheet = { ...emptySheet(), holidays: { "0": true, "1": false } };
        expect(isHoliday(sheet, "2027-01", 0)).toBe(true);
        expect(isHoliday(sheet, "2027-01", 1)).toBe(false);
    });

    it("自動應休天數 = 本月假日天數，標了國定假日就跟著加", () => {
        expect(autoOffTarget(undefined, "2027-01")).toBe(10);
        expect(autoOffTarget({ ...emptySheet(), holidays: { "0": true } }, "2027-01")).toBe(11);
    });
});

describe("格子", () => {
    it("填格子會鎖定，清掉會解鎖；清除自動排的只留鎖定的", () => {
        let sheet = emptySheet();
        sheet = paintCell(sheet, "p0", 3, 31, OFF_ID);
        expect(sheet.cells.p0[3]).toBe(OFF_ID);
        expect(sheet.locks.p0[3]).toBe(true);
        sheet = { ...sheet, cells: { p0: sheet.cells.p0.map((v, d) => (d === 4 ? "D" : v)) } };
        sheet = clearUnlocked(sheet, ["p0"], 31);
        expect(sheet.cells.p0[3]).toBe(OFF_ID);
        expect(sheet.cells.p0[4]).toBeNull();
        sheet = paintCell(sheet, "p0", 3, 31, null);
        expect(sheet.cells.p0[3]).toBeNull();
        expect(sheet.locks.p0[3]).toBe(false);
    });

    it("排班結果寫回表上，鎖定的格子不動，人員與班別對得上", () => {
        const save = withStaff(20);
        save.staff[0].denied = ["E", "N"];
        let sheet = paintCell(emptySheet(), "p1", 0, 31, OFF_ID);
        sheet = paintCell(sheet, "p2", 5, 31, "N");
        save.sheets[save.month] = sheet;

        const problem = buildProblem(save, sheet);
        expect(problem.fixed[1][0]).toBe(OFF);
        expect(problem.fixed[2][5]).toBe(3);
        expect(problem.allowed[0]).toEqual([true, false, false]);
        expect(problem.forbidden[1][0]).toBe(true);
        expect(problem.offTarget[0]).toBe(10);

        const solved = applySolution(save, sheet, solve(problem, 1));
        expect(solved.cells.p1[0]).toBe(OFF_ID);
        expect(solved.cells.p2[5]).toBe("N");
        expect(solved.cells.p0.every(v => v === "D" || v === OFF_ID)).toBe(true);
        expect(checkRoster(problem, gridOf(save, solved))).toEqual([]);
    });

    it("個人應休天數優先於全體設定", () => {
        const save = withStaff(2);
        save.offDefault = 8;
        save.staff[1].offTarget = 12;
        expect(buildProblem(save, undefined).offTarget).toEqual([8, 12]);
    });

    it("被刪掉的班別在格子裡當成空格", () => {
        const save = withStaff(1);
        const sheet = paintCell(emptySheet(), "p0", 0, 31, "X");
        expect(gridOf(save, sheet)[0][0]).toBeNull();
    });
});

describe("parseSave", () => {
    it("存檔來回不變", () => {
        const save = withStaff(3);
        save.sheets[save.month] = paintCell(emptySheet(), "p0", 2, 31, OFF_ID);
        expect(parseSave(JSON.parse(JSON.stringify(save)))).toEqual(save);
    });

    it("壞掉或版本不符回 null，不默默換成空白", () => {
        const save = withStaff(1);
        expect(parseSave(null)).toBeNull();
        expect(parseSave({ ...save, version: 2 })).toBeNull();
        expect(parseSave({ ...save, month: "2027-13" })).toBeNull();
        expect(parseSave({ ...save, shifts: [] })).toBeNull();
        expect(parseSave({ ...save, staff: [{ id: "x" }] })).toBeNull();
        expect(parseSave({ ...save, sheets: { "2027-01": { cells: [] } } })).toBeNull();
    });
});
