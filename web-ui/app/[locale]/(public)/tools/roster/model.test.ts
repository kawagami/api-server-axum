import { describe, expect, it } from "vitest";
import en from "../../../../../messages/en.json";
import ja from "../../../../../messages/ja.json";
import zhTW from "../../../../../messages/zh-TW.json";
import { checkRoster, LEAVE, OFF, solve } from "./engine";
import {
    applySolution,
    autoOffTarget,
    buildProblem,
    clearUnlocked,
    dropCellValue,
    dropUnknownValues,
    emptySave,
    emptySheet,
    freeShiftCode,
    gridOf,
    hasUnfinishedField,
    isHoliday,
    issueCells,
    lockThrough,
    monthDays,
    nextMonth,
    OFF_ID,
    paintCell,
    parseNames,
    MAX_CODE_LEN,
    MAX_SHIFT_NAME_LEN,
    parseSave,
    type LeaveDef,
    type RosterSave,
} from "./model";

const LEAVES: LeaveDef[] = [
    { id: "annual", code: "特", name: "特休" },
    { id: "sick", code: "病", name: "病假" },
];

function withStaff(count: number, month = "2027-01"): RosterSave {
    const save = emptySave(month, LEAVES);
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

    it("刪掉班別或假別時，填了它的格子清成空格並解鎖", () => {
        let sheet = paintCell(emptySheet(), "p0", 0, 31, "sick");
        sheet = paintCell(sheet, "p0", 1, 31, "N");
        const out = dropCellValue({ "2027-01": sheet, "2027-02": emptySheet() }, "sick");
        expect(out["2027-01"].cells.p0.slice(0, 2)).toEqual([null, "N"]);
        expect(out["2027-01"].locks.p0.slice(0, 2)).toEqual([false, true]);
        expect(out["2027-02"]).toEqual(emptySheet());
    });

    it("復原回刪班別之前的表：已經沒有的班別清成空格並解鎖，其他不動", () => {
        const save = withStaff(1);
        save.shifts = save.shifts.filter(s => s.id !== "N");
        let sheet = paintCell(emptySheet(), "p0", 0, 31, "N");
        sheet = paintCell(sheet, "p0", 1, 31, "sick");
        const out = dropUnknownValues(save, sheet);
        expect(out.cells.p0.slice(0, 2)).toEqual([null, "sick"]);
        expect(out.locks.p0.slice(0, 2)).toEqual([false, true]);
        expect(dropUnknownValues(withStaff(1), sheet)).toEqual(sheet);
    });
});

describe("假別", () => {
    it("請假格一律當鎖定交給引擎，排完原樣保留、不算休也不算上班", () => {
        const save = withStaff(20);
        let sheet = emptySheet();
        for (const d of [3, 4, 5]) sheet = paintCell(sheet, "p0", d, 31, "annual");
        // 就算沒有鎖旗標（舊資料、手改備份檔），請假格也不能被排掉
        sheet = { ...sheet, cells: { ...sheet.cells, p1: Array.from({ length: 31 }, (_, d) => (d === 9 ? "sick" : null)) } };
        save.sheets[save.month] = sheet;

        const problem = buildProblem(save, sheet);
        expect(problem.fixed[0].slice(3, 6)).toEqual([LEAVE, LEAVE, LEAVE]);
        expect(problem.fixed[1][9]).toBe(LEAVE);

        const solved = applySolution(save, sheet, solve(problem, 1));
        expect(solved.cells.p0.slice(3, 6)).toEqual(["annual", "annual", "annual"]);
        expect(solved.cells.p1[9]).toBe("sick");
        // 請假不扣應休：照樣休滿 10 天
        expect(solved.cells.p0.filter(v => v === OFF_ID)).toHaveLength(10);
        expect(checkRoster(problem, gridOf(save, solved))).toEqual([]);
    });

    it("各語系的預設假別都在長度上限內（超過的話存檔重新整理後會讀不回來）", () => {
        for (const messages of [zhTW, en, ja]) {
            const r = messages.Roster;
            for (const code of [r.leaveAnnualCode, r.leaveSickCode, r.leaveNewCode]) expect([...code].length).toBeLessThanOrEqual(MAX_CODE_LEN);
            for (const name of [r.leaveAnnualName, r.leaveSickName]) expect(name.length).toBeLessThanOrEqual(MAX_SHIFT_NAME_LEN);
        }
    });
});

describe("跨月", () => {
    it("讀上個月底的格子：最後一天的班、月底連上幾天；請假、空格、沒有上個月都會斷開", () => {
        const save = withStaff(4, "2027-02");
        const jan = (tail: (string | null)[]) => [...new Array(31 - tail.length).fill(OFF_ID), ...tail];
        save.sheets["2027-01"] = {
            ...emptySheet(),
            cells: { p0: jan(["D", "E", "N"]), p1: jan(["N", "annual"]), p2: jan(["D", null]) },
        };
        const problem = buildProblem(save, undefined);
        expect(problem.prevLast).toEqual([3, LEAVE, null, null]);
        expect(problem.prevStreak).toEqual([3, 0, 0, 0]);
        expect(buildProblem(withStaff(1, "2027-02"), undefined).prevLast).toEqual([null]);
    });

    it("跨月連續上班只標這個月的格子", () => {
        expect(issueCells([{ kind: "streak", person: 0, day: 0, length: 8, carried: 3 }])).toEqual(new Set(["0-0", "0-1", "0-2", "0-3", "0-4"]));
        expect(issueCells([{ kind: "transition", person: 1, day: 0, from: 2, to: 0 }])).toEqual(new Set(["1-0"]));
    });

    it("跨年也找得到上個月", () => {
        const save = withStaff(1, "2027-01");
        save.sheets["2026-12"] = { ...emptySheet(), cells: { p0: [...new Array(30).fill(OFF_ID), "N"] } };
        expect(buildProblem(save, undefined).prevLast).toEqual([3]);
    });
});

describe("鎖住前幾天", () => {
    it("鎖住到指定那天為止有值的格子，空格與之後的不動，回傳新鎖幾格", () => {
        let sheet = paintCell(emptySheet(), "p0", 1, 31, OFF_ID);
        sheet = { ...sheet, cells: { p0: sheet.cells.p0.map((v, d) => (d === 0 || d === 2 || d === 5 ? "D" : v)) } };
        const { sheet: locked, count } = lockThrough(sheet, ["p0", "p1"], 2, 31);
        expect(count).toBe(2); // 第 0、2 天；第 1 天本來就鎖了
        expect(locked.locks.p0.slice(0, 6)).toEqual([true, true, true, false, false, false]);
        expect(locked.locks.p1.every(l => !l)).toBe(true);
        expect(lockThrough(locked, ["p0"], 2, 31).count).toBe(0);
        // 鎖了之後「清除自動排的格子」留得住
        expect(clearUnlocked(locked, ["p0"], 31).cells.p0.slice(0, 6)).toEqual(["D", OFF_ID, "D", null, null, null]);
    });
});

describe("parseSave", () => {
    it("姓名或代碼空白的存檔讀不回來，所以 hasUnfinishedField 擋著不存", () => {
        const full = withStaff(2);
        expect(hasUnfinishedField(full)).toBe(false);
        const blanks = [
            { ...full, staff: full.staff.map((p, i) => (i ? p : { ...p, name: "" })) },
            { ...full, shifts: full.shifts.map((s, i) => (i ? s : { ...s, code: "" })) },
            { ...full, leaves: full.leaves.map((l, i) => (i ? l : { ...l, code: "" })) },
        ];
        for (const save of blanks) {
            expect(parseSave(save, [])).toBeNull();
            expect(hasUnfinishedField(save)).toBe(true);
        }
    });

    it("存檔來回不變", () => {
        const save = withStaff(3);
        save.sheets[save.month] = paintCell(emptySheet(), "p0", 2, 31, OFF_ID);
        expect(parseSave(JSON.parse(JSON.stringify(save)), [])).toEqual(save);
    });

    it("第 1 版存檔（還沒有假別）升級：補上預設假別，其餘不變", () => {
        const save = withStaff(2);
        save.sheets[save.month] = paintCell(emptySheet(), "p0", 2, 31, OFF_ID);
        const { leaves: _, ...rest } = save;
        const v1 = JSON.parse(JSON.stringify({ ...rest, version: 1 }));
        expect(parseSave(v1, LEAVES)).toEqual(save);
    });

    it("假別與班別的 id 撞在一起不收（格子分不出是哪個）", () => {
        const save = withStaff(1);
        expect(parseSave({ ...save, leaves: [{ id: "D", code: "特", name: "" }] }, [])).toBeNull();
        expect(parseSave({ ...save, leaves: [{ id: "OFF", code: "特", name: "" }] }, [])).toBeNull();
        expect(parseSave({ ...save, leaves: undefined }, [])).toBeNull();
        // 假別最多 8 種
        const leaves = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `l${i}`, code: `${i}`, name: "" }));
        expect(parseSave({ ...save, leaves: leaves(8) }, [])?.leaves).toHaveLength(8);
        expect(parseSave({ ...save, leaves: leaves(9) }, [])).toBeNull();
    });

    it("壞掉或版本不符回 null，不默默換成空白", () => {
        const save = withStaff(1);
        expect(parseSave(null, [])).toBeNull();
        expect(parseSave({ ...save, version: 3 }, [])).toBeNull();
        expect(parseSave({ ...save, month: "2027-13" }, [])).toBeNull();
        expect(parseSave({ ...save, shifts: [] }, [])).toBeNull();
        expect(parseSave({ ...save, staff: [{ id: "x" }] }, [])).toBeNull();
        expect(parseSave({ ...save, sheets: { "2027-01": { cells: [] } } }, [])).toBeNull();
    });
});

describe("打到一半的欄位", () => {
    it("輸入法組字超過字數上限時不存（存了整份讀不回來）", () => {
        const save = emptySave("2027-01", []);
        expect(hasUnfinishedField(save)).toBe(false);
        save.shifts[0].code = "ㄅㄞˊㄅㄢ";
        expect(parseSave(JSON.parse(JSON.stringify(save)), [])).toBeNull();
        expect(hasUnfinishedField(save)).toBe(true);
    });

    it("自訂班別的預設代碼跳過已經有人用的數字", () => {
        const shifts = emptySave("2027-01", []).shifts;
        expect(freeShiftCode(shifts, 4)).toBe("4");
        expect(freeShiftCode([...shifts, { id: "x", code: "5", name: "", weekday: 1, holiday: 1 }], 5)).toBe("6");
    });
});
