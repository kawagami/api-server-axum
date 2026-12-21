import { describe, expect, it } from "vitest";
import { solve } from "./engine";
import { applySolution, buildProblem, emptySave, emptySheet, OFF_ID, paintCell, type RosterSave } from "./model";
import { decodeShared, encodeShared, parseShared, toPrintData, toShared, type SharedRoster } from "./share";

const NAMES = { D: "白班", E: "小夜", N: "大夜" } as Record<string, string>;

function filledSave(count: number): RosterSave {
    const save = emptySave("2027-01");
    save.title = "放射科";
    save.staff = Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `放射師${i + 1}`, offTarget: null, denied: [] }));
    let sheet = paintCell(emptySheet(), "p0", 0, 31, OFF_ID);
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
    it("格子轉成 0 未排／1 休／2 起班別，假日含週末與手動標記", () => {
        const save = emptySave("2027-01");
        save.staff = [{ id: "a", name: "甲", offTarget: null, denied: [] }];
        let sheet = paintCell(emptySheet(), "a", 0, 31, OFF_ID);
        sheet = paintCell(sheet, "a", 1, 31, "N");
        sheet = paintCell(sheet, "a", 2, 31, "GONE"); // 班別被刪掉 → 當未排
        sheet = { ...sheet, holidays: { "3": true } };
        const s = toShared(save, sheet, { staff: ["甲"], shift: id => NAMES[id], offCode: "休", offName: "休假" });
        expect(s.cells[0].slice(0, 5)).toEqual([1, 4, 0, 0, 0]);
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
        expect(hash.startsWith("1.")).toBe(true);
        expect(hash.length).toBeLessThan(1500);
    });

    it("截斷、亂改、版本不對、空的都不收", async () => {
        const hash = await encodeShared(shared(filledSave(5)));
        expect(await decodeShared("")).toBeNull();
        expect(await decodeShared("#")).toBeNull();
        expect(await decodeShared(hash.slice(0, hash.length - 20))).toBeNull();
        expect(await decodeShared(`2.${hash.slice(2)}`)).toBeNull();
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
    const valid = () => ({ t: "", m: "2027-02", s: [["D", "白班"]], o: ["休", "休假"], n: ["甲"], c: "1".repeat(28), h: "0".repeat(28) });

    it("合法的收", () => {
        expect(parseShared(valid())?.cells[0]).toHaveLength(28);
    });

    it("格子數、格子值、假日長度、月份不對都不收", () => {
        expect(parseShared({ ...valid(), c: "1".repeat(27) })).toBeNull();
        expect(parseShared({ ...valid(), c: "3" + "1".repeat(27) })).toBeNull(); // 只有 1 個班別，最大值是 2
        expect(parseShared({ ...valid(), h: "0".repeat(31) })).toBeNull();
        expect(parseShared({ ...valid(), m: "2027-13" })).toBeNull();
        expect(parseShared({ ...valid(), n: [] })).toBeNull();
        expect(parseShared({ ...valid(), s: [["", "x"]] })).toBeNull();
        expect(parseShared(null)).toBeNull();
    });
});

describe("toPrintData", () => {
    it("每人各班天數、每天各班人數、代碼說明", () => {
        const s = parseShared({ t: "放射科", m: "2027-02", s: [["D", "白班"], ["N", "大夜"]], o: ["休", "休假"], n: ["甲", "乙"], c: "2301".repeat(7) + "3210".repeat(7), h: "0".repeat(28) })!;
        const data = toPrintData(s, { lang: "zh-TW", heading: "放射科 2027年2月 班表", staffHeader: "姓名", footerLabel: c => `${c} 人數` });
        expect(data.rows[0].cells.slice(0, 4)).toEqual(["D", "N", "", "休"]);
        expect(data.rows[0].totals).toEqual(["7", "7", "7"]);
        expect(data.totalHeaders).toEqual(["D", "N", "休"]);
        expect(data.footer[0].label).toBe("D 人數");
        expect(data.footer[0].cells.slice(0, 4)).toEqual(["1", "1", "0", "0"]);
        expect(data.legend).toBe("D = 白班　N = 大夜　休 = 休假");
        expect(data.columns[0]).toEqual({ day: "1", weekday: "一", holiday: false });
    });
});
