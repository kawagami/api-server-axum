import { describe, expect, it } from "vitest";
import { solve } from "./engine";
import { applySolution, buildProblem, emptySave, emptySheet, OFF_ID, paintCell, type LeaveDef, type RosterSave } from "./model";
import { decodeShared, encodeShared, parseShared, toPrintData, toShared, type SharedRoster } from "./share";

const NAMES = { D: "白班", E: "小夜", N: "大夜" } as Record<string, string>;
const LEAVES: LeaveDef[] = [
    { id: "annual", code: "特", name: "特休" },
    { id: "sick", code: "病", name: "" },
];
const LABELS = { lang: "zh-TW", heading: "放射科 2027年2月 班表", staffHeader: "姓名", leaveHeader: "假", footerLabel: (c: string) => `${c} 人數` };

function filledSave(count: number): RosterSave {
    const save = emptySave("2027-01", LEAVES);
    save.title = "放射科";
    save.staff = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `放射師${i + 1}`, offTarget: null, denied: [] }));
    let sheet = paintCell(emptySheet(), "p0", 0, 31, OFF_ID);
    sheet = paintCell(sheet, "p1", 4, 31, "sick");
    sheet = { ...sheet, holidays: { "0": true } };
    sheet = applySolution(save, sheet, solve(buildProblem(save, sheet), 1));
    save.sheets[save.month] = sheet;
    return save;
}

function shared(save: RosterSave): SharedRoster {
    return toShared(save, save.sheets[save.month], {
        staff: save.staff.map(p => p.name),
        shift: id => NAMES[id] ?? id,
        offCode: "休",
        offName: "休假",
    });
}

describe("toShared", () => {
    it("格子轉成 0 未排／1 休／2 起班別、再來是假別，假日含週末與手動標記", () => {
        const save = emptySave("2027-01", LEAVES);
        save.staff = [{ id: "a", name: "甲", offTarget: null, denied: [] }];
        let sheet = paintCell(emptySheet(), "a", 0, 31, OFF_ID);
        sheet = paintCell(sheet, "a", 1, 31, "N");
        sheet = paintCell(sheet, "a", 2, 31, "GONE"); // 班別被刪掉 → 當未排
        sheet = paintCell(sheet, "a", 3, 31, "annual");
        sheet = paintCell(sheet, "a", 4, 31, "sick");
        sheet = { ...sheet, holidays: { "3": true } };
        const s = toShared(save, sheet, { staff: ["甲"], shift: id => NAMES[id], offCode: "休", offName: "休假" });
        expect(s.cells[0].slice(0, 6)).toEqual([1, 4, 0, 5, 6, 0]);
        // 沒填名稱的假別用代碼當名稱
        expect(s.leaves).toEqual([
            { code: "特", name: "特休" },
            { code: "病", name: "病" },
        ]);
        expect(s.shifts).toEqual([
            { code: "D", name: "白班" },
            { code: "E", name: "小夜" },
            { code: "N", name: "大夜" },
        ]);
        // 2027-01-02 週六、03 週日、04 手動標成假日
        expect(s.holidays.slice(0, 5)).toEqual([false, true, true, true, false]);
    });
});

describe("encodeShared / decodeShared", () => {
    it("來回一致", async () => {
        const s = shared(filledSave(9));
        expect(await decodeShared(`#${await encodeShared(s)}`)).toEqual(s);
    });

    it("20 人一個月的連結夠短，貼到通訊軟體不會出問題", async () => {
        const hash = await encodeShared(shared(filledSave(20)));
        expect(hash.startsWith("2.")).toBe(true);
        expect(hash.length).toBeLessThan(1500);
    });

    it("截斷、亂改、版本不對、空的都不收", async () => {
        const hash = await encodeShared(shared(filledSave(5)));
        expect(await decodeShared("")).toBeNull();
        expect(await decodeShared("#")).toBeNull();
        expect(await decodeShared(hash.slice(0, hash.length - 20))).toBeNull();
        expect(await decodeShared(`3.${hash.slice(2)}`)).toBeNull();
        expect(await decodeShared(`${hash.slice(0, 10)}!${hash.slice(11)}`)).toBeNull();
        expect(await decodeShared(`1.${"A".repeat(50_000)}`)).toBeNull();
    });

    it("解壓後超過上限就放棄（解壓炸彈）", async () => {
        const huge = new TextEncoder().encode(" ".repeat(2_000_000));
        const stream = new Blob([huge]).stream().pipeThrough(new CompressionStream("deflate-raw"));
        const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
        const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        expect(await decodeShared(`1.${b64}`)).toBeNull();
    });
});

describe("parseShared", () => {
    const valid = () => ({ t: "", m: "2027-02", s: [["D", "白班"]], l: [["特", "特休"]], o: ["休", "休假"], n: ["甲"], c: "1".repeat(28), h: "0".repeat(28) });

    it("合法的收", () => {
        expect(parseShared(valid())?.cells[0]).toHaveLength(28);
    });

    it("第 1 版連結（沒有假別）照樣讀，當成沒有假別；第 2 版少了假別不收", () => {
        const { l: _, ...v1 } = valid();
        expect(parseShared(v1, 1)?.leaves).toEqual([]);
        expect(toPrintData(parseShared(v1, 1)!, LABELS).totalHeaders).toEqual(["D", "休"]); // 沒有假別就沒有「假」欄
        expect(parseShared({ ...v1, c: "3" + "1".repeat(27) }, 1)).toBeNull();
        expect(parseShared(v1)).toBeNull();
    });

    it("格子數、格子值、假日長度、月份不對都不收", () => {
        expect(parseShared({ ...valid(), c: "1".repeat(27) })).toBeNull();
        expect(parseShared({ ...valid(), c: "3" + "1".repeat(27) })?.cells[0][0]).toBe(3); // 3 = 第 1 個假別
        expect(parseShared({ ...valid(), c: "4" + "1".repeat(27) })).toBeNull(); // 1 班 1 假，最大值是 3
        expect(parseShared({ ...valid(), h: "0".repeat(31) })).toBeNull();
        expect(parseShared({ ...valid(), m: "2027-13" })).toBeNull();
        expect(parseShared({ ...valid(), n: [] })).toBeNull();
        expect(parseShared({ ...valid(), s: [["", "x"]] })).toBeNull();
        expect(parseShared(null)).toBeNull();
    });
});

describe("toPrintData", () => {
    it("每人各班天數、每天各班人數、代碼說明", () => {
        const s = parseShared({ t: "放射科", m: "2027-02", s: [["D", "白班"], ["N", "大夜"]], l: [["特", "特休"]], o: ["休", "休假"], n: ["甲", "乙"], c: "2301".repeat(6) + "4441" + "3210".repeat(7), h: "0".repeat(28) })!;
        const data = toPrintData(s, LABELS);
        expect(data.rows[0].cells.slice(0, 4)).toEqual(["D", "N", "", "休"]);
        expect(data.rows[0].cells.slice(24, 28)).toEqual(["特", "特", "特", "休"]);
        expect(data.rows[0].totals).toEqual(["6", "6", "7", "3"]);
        expect(data.rows[1].totals).toEqual(["7", "7", "7", "0"]);
        expect(data.totalHeaders).toEqual(["D", "N", "休", "假"]);
        expect(data.footer[0].label).toBe("D 人數");
        expect(data.footer[0].cells.slice(0, 4)).toEqual(["1", "1", "0", "0"]);
        expect(data.footer[0].cells[24]).toBe("0");
        expect(data.legend).toBe("D = 白班　N = 大夜　休 = 休假　特 = 特休");
        expect(data.columns[0]).toEqual({ day: "1", weekday: "一", holiday: false });
    });
});

describe("種類很多時", () => {
    it("6 種班 + 8 種假全部用到，編碼再解碼一字不差", async () => {
        const save = emptySave("2027-01", Array.from({ length: 8 }, (_, i) => ({ id: `l${i}`, code: `假${i}`, name: "" })));
        for (let i = 4; i <= 6; i++) save.shifts.push({ id: `s${i}`, code: String(i), name: "", weekday: 0, holiday: 0 });
        save.staff = [{ id: "a", name: "甲", offTarget: null, denied: [] }];
        [...save.shifts, ...save.leaves].forEach((x, d) => {
            save.sheets[save.month] = paintCell(save.sheets[save.month] ?? emptySheet(), "a", d, 31, x.id);
        });
        const data = shared(save);
        expect(Math.max(...data.cells[0])).toBe(15);
        expect(await decodeShared(await encodeShared(data))).toEqual(data);
    });
});
