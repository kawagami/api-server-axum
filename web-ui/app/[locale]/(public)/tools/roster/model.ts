/**
 * 排班的資料模型：存檔格式、月份計算、與引擎（`engine.ts`，純數字）之間的轉換。
 * 純函式、零 DOM，可單測。
 *
 * 存檔是 localStorage 一包（`SAVE_KEY`），**每個月份各存一張表**（`sheets["2027-01"]`）：
 * 換月份只是切到另一張，不會把上個月排好的表洗掉。人員以 id 對應格子，增刪人員不會錯位。
 * **格式改了要把 `SAVE_VERSION` 加一、在 `parseSave` 補轉換並加測試**（同數獨、荒原拓荒）。
 * 版本紀錄：1 → 2（2026-12）加了假別 `leaves`，舊存檔補上預設假別。
 */

import { LEAVE, OFF, type Issue, type Problem } from "./engine";

export const SAVE_KEY = "tools:roster";
export const SAVE_VERSION = 2;

/** 格子值「休」。其餘格子值是班別 id 或假別 id */
export const OFF_ID = "OFF";

export const MAX_STAFF = 60;
export const MAX_SHIFTS = 6;
/** 特休、病假、事假、公假、喪假、婚假、產假、補休 */
export const MAX_LEAVES = 8;
export const MAX_CODE_LEN = 3;
/** 班別與假別名稱共用。2026-12 由 10 放寬到 20：英文預設「Annual leave」就 12 字（只放寬，舊存檔與舊連結照樣有效） */
export const MAX_SHIFT_NAME_LEN = 20;
export const MAX_STAFF_NAME_LEN = 20;
export const MAX_NEED = 30;
export const MAX_TITLE_LEN = 30;

export interface ShiftDef {
    id: string;
    /** 格子裡顯示的代碼（D / E / N） */
    code: string;
    /** 空字串 = 用 i18n 的預設名稱（只有預設的 D / E / N 有） */
    name: string;
    /** 平日最少人數 */
    weekday: number;
    /** 假日最少人數 */
    holiday: number;
}

/**
 * 假別（特休、病假…）：一律是使用者自己填的鎖定格，自動排班不會排。
 * 不算上班人數、不算應休（例休）天數，但會中斷連續上班。
 * 代碼與名稱在建立時就照語系寫好（`defaultLeaves` 由畫面端給），之後跟使用者自訂的一樣存著。
 */
export interface LeaveDef {
    id: string;
    code: string;
    name: string;
}

export interface StaffDef {
    id: string;
    name: string;
    /** 個人應休天數，null = 用全體預設 */
    offTarget: number | null;
    /** 不能上的班別 id（存「不能」而不是「能」：新增班別時大家預設都能上） */
    denied: string[];
}

export interface Sheet {
    /** staffId → 每天的格子（班別 id / 假別 id / `OFF_ID` / null = 還沒排） */
    cells: Record<string, (string | null)[]>;
    /** staffId → 每天是否鎖定（使用者自己填的格子；自動排班不會動） */
    locks: Record<string, boolean[]>;
    /** 日序（0-based，字串）→ 是否為假日。沒有的日子照星期六日判斷 */
    holidays: Record<string, boolean>;
}

export interface RosterSave {
    version: typeof SAVE_VERSION;
    shifts: ShiftDef[];
    leaves: LeaveDef[];
    staff: StaffDef[];
    /** 禁止的接班，`"E>D"` = 前一天小夜、隔天不可白班 */
    forbidden: string[];
    maxConsecutive: number;
    /** 全體應休天數，null = 自動（本月假日天數） */
    offDefault: number | null;
    /** 列印的表頭（單位名稱），空字串 = 只印月份 */
    title: string;
    /** `YYYY-MM` */
    month: string;
    sheets: Record<string, Sheet>;
}

/** 預設人數只是起點（單位大小差很多），使用者一定會改 */
export const DEFAULT_SHIFTS: ShiftDef[] = [
    { id: "D", code: "D", name: "", weekday: 3, holiday: 2 },
    { id: "E", code: "E", name: "", weekday: 2, holiday: 1 },
    { id: "N", code: "N", name: "", weekday: 1, holiday: 1 },
];

/** 輪班間隔 11 小時：小夜不接白班、大夜不接白班與小夜 */
export const DEFAULT_FORBIDDEN = ["E>D", "N>D", "N>E"];

/** 勞基法：每 7 天至少 1 天例假 → 最多連上 6 天 */
export const DEFAULT_MAX_CONSECUTIVE = 6;

/** `leaves` = 預設假別（代碼與名稱跟著語系，由畫面端給） */
export function emptySave(month: string, leaves: LeaveDef[]): RosterSave {
    return {
        version: SAVE_VERSION,
        shifts: DEFAULT_SHIFTS.map(s => ({ ...s })),
        leaves: leaves.map(l => ({ ...l })),
        staff: [],
        forbidden: [...DEFAULT_FORBIDDEN],
        maxConsecutive: DEFAULT_MAX_CONSECUTIVE,
        offDefault: null,
        title: "",
        month,
        sheets: {},
    };
}

export function emptySheet(): Sheet {
    return { cells: {}, locks: {}, holidays: {} };
}

/**
 * 一次貼上多筆姓名：逗號（半／全形）、分號、頓號、換行、Tab 都當分隔。
 * 空白**不當**分隔（"王 小明" 是一個人）。順序保留、去掉重複與空字串。
 */
export function parseNames(input: string): string[] {
    const seen = new Set<string>();
    return input
        .split(/[\n\r\t,，;；、]+/)
        .map(part => part.trim())
        .filter(name => {
            if (!name || seen.has(name)) return false;
            seen.add(name);
            return true;
        });
}

// ---------- 月份 ----------

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isMonth(value: unknown): value is string {
    return typeof value === "string" && MONTH_RE.test(value);
}

/** 台北日期 `YYYY-MM-DD` → 下個月 `YYYY-MM`（排班通常是排下個月） */
export function nextMonth(today: string): string {
    const [y, m] = today.split("-").map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

/** `YYYY-MM` 往前／往後幾個月 */
export function shiftMonth(month: string, delta: number): string {
    const [y, m] = month.split("-").map(Number);
    const index = y * 12 + (m - 1) + delta;
    return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function monthDays(month: string): number {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 牆上日期，一律 UTC 建構，格式化時要指定 `timeZone: "UTC"` */
export function monthDate(month: string, day: number): Date {
    const [y, m] = month.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, day + 1));
}

export function isHoliday(sheet: Sheet | undefined, month: string, day: number): boolean {
    const override = sheet?.holidays[String(day)];
    if (override !== undefined) return override;
    const weekday = monthDate(month, day).getUTCDay();
    return weekday === 0 || weekday === 6;
}

export function holidayFlags(sheet: Sheet | undefined, month: string): boolean[] {
    return Array.from({ length: monthDays(month) }, (_, d) => isHoliday(sheet, month, d));
}

/** 自動的應休天數 = 本月假日天數（週末加上手動標的假日），即「比照行事曆紅字」 */
export function autoOffTarget(sheet: Sheet | undefined, month: string): number {
    return holidayFlags(sheet, month).filter(Boolean).length;
}

export function offTargetOf(save: RosterSave, staff: StaffDef, sheet: Sheet | undefined): number {
    return staff.offTarget ?? save.offDefault ?? autoOffTarget(sheet, save.month);
}

// ---------- 格子 ----------

/** 補齊／截斷到本月天數（人員是後來才加的、或存檔是別的月份長度） */
export function rowOf<T>(row: T[] | undefined, days: number, fill: T): T[] {
    return Array.from({ length: days }, (_, d) => row?.[d] ?? fill);
}

export function cellsOf(sheet: Sheet | undefined, staffId: string, days: number): (string | null)[] {
    return rowOf(sheet?.cells[staffId], days, null);
}

export function locksOf(sheet: Sheet | undefined, staffId: string, days: number): boolean[] {
    return rowOf(sheet?.locks[staffId], days, false);
}

/** 填一格：value = null 表示「清掉、交給自動排班」；其餘一律鎖定 */
export function paintCell(sheet: Sheet, staffId: string, day: number, days: number, value: string | null): Sheet {
    const cells = cellsOf(sheet, staffId, days);
    const locks = locksOf(sheet, staffId, days);
    cells[day] = value;
    locks[day] = value !== null;
    return { ...sheet, cells: { ...sheet.cells, [staffId]: cells }, locks: { ...sheet.locks, [staffId]: locks } };
}

/**
 * 把第 0～`lastDay` 天已經有值的格子都鎖住（當成自己填的），回傳新的表與新鎖住幾格。
 * 用在月中有人請假要重排：前面已經上過的班不能被自動排班改掉。空格不鎖，留給自動排班補。
 */
export function lockThrough(sheet: Sheet, staffIds: string[], lastDay: number, days: number): { sheet: Sheet; count: number } {
    const locks: Sheet["locks"] = { ...sheet.locks };
    let count = 0;
    for (const id of staffIds) {
        const cells = cellsOf(sheet, id, days);
        const row = locksOf(sheet, id, days);
        for (let d = 0; d <= lastDay && d < days; d++) {
            if (cells[d] !== null && !row[d]) {
                row[d] = true;
                count++;
            }
        }
        locks[id] = row;
    }
    return { sheet: { ...sheet, locks }, count };
}

/**
 * 刪掉班別或假別時，把所有月份裡填了它的格子清成空格並解鎖。
 * 不清的話那格會留著不認得的 id 又是鎖定的：表上顯示「?」，自動排班也補不進去。
 */
export function dropCellValue(sheets: Record<string, Sheet>, id: string): Record<string, Sheet> {
    const out: Record<string, Sheet> = {};
    for (const [month, sheet] of Object.entries(sheets)) {
        const cells: Sheet["cells"] = {};
        const locks: Sheet["locks"] = { ...sheet.locks };
        for (const [staffId, row] of Object.entries(sheet.cells)) {
            if (!row.includes(id)) {
                cells[staffId] = row;
                continue;
            }
            cells[staffId] = row.map(v => (v === id ? null : v));
            locks[staffId] = (sheet.locks[staffId] ?? []).map((locked, d) => locked && row[d] !== id);
        }
        out[month] = { ...sheet, cells, locks };
    }
    return out;
}

/** 把班別、假別都已經刪掉的格子清成空格（復原會拿回刪除之前的表） */
export function dropUnknownValues(save: RosterSave, sheet: Sheet): Sheet {
    const known = new Set<string | null>([null, OFF_ID, ...save.shifts.map(s => s.id), ...save.leaves.map(l => l.id)]);
    const unknown = new Set(Object.values(sheet.cells).flat().filter(v => !known.has(v)));
    let sheets: Record<string, Sheet> = { sheet };
    for (const id of unknown) sheets = dropCellValue(sheets, id!);
    return sheets.sheet;
}

/** 清掉自動排的格子，只留使用者自己填的 */
export function clearUnlocked(sheet: Sheet, staffIds: string[], days: number): Sheet {
    const cells: Sheet["cells"] = { ...sheet.cells };
    for (const id of staffIds) {
        const locks = locksOf(sheet, id, days);
        cells[id] = cellsOf(sheet, id, days).map((v, d) => (locks[d] ? v : null));
    }
    return { ...sheet, cells };
}

// ---------- 與引擎的轉換 ----------

/** 格子值（id）→ 引擎的數字：休 0、班別 1..S、假別一律 `LEAVE`（引擎不分假別） */
function cellIndex(save: RosterSave): Map<string, number> {
    const map = new Map<string, number>([[OFF_ID, OFF]]);
    save.shifts.forEach((s, i) => map.set(s.id, i + 1));
    for (const l of save.leaves) map.set(l.id, LEAVE);
    return map;
}

/**
 * 上個月底接到這個月的狀態：最後一天的格子、月底連續上班幾天。
 * 沒有上個月的表、或那個人上個月還沒加入，就當成不知道（不檢查）。只往前看：改上個月時不會回頭檢查這個月
 */
function carryOver(save: RosterSave, index: Map<string, number>): { last: (number | null)[]; streak: number[] } {
    const month = shiftMonth(save.month, -1);
    const sheet = save.sheets[month];
    const days = monthDays(month);
    const rows = save.staff.map(p => cellsOf(sheet, p.id, days).map(v => (v === null ? null : (index.get(v) ?? null))));
    return {
        last: rows.map(row => row[days - 1]),
        streak: rows.map(row => {
            let n = 0;
            for (let d = days - 1; d >= 0; d--) {
                const v = row[d];
                if (v === null || v <= 0) break;
                n++;
            }
            return n;
        }),
    };
}

/** 存檔 → 引擎的題目（`fixed` = 鎖定的格子；請假格一律當鎖定，不管 lock 旗標） */
export function buildProblem(save: RosterSave, sheet: Sheet | undefined): Problem {
    const days = monthDays(save.month);
    const index = cellIndex(save);
    const carry = carryOver(save, index);
    const holiday = holidayFlags(sheet, save.month);
    const forbidden = new Set(save.forbidden);
    return {
        days,
        shiftCount: save.shifts.length,
        need: holiday.map(h => save.shifts.map(s => (h ? s.holiday : s.weekday))),
        allowed: save.staff.map(p => save.shifts.map(s => !p.denied.includes(s.id))),
        offTarget: save.staff.map(p => offTargetOf(save, p, sheet)),
        forbidden: save.shifts.map(from => save.shifts.map(to => forbidden.has(`${from.id}>${to.id}`))),
        maxConsecutive: save.maxConsecutive,
        holiday,
        fixed: save.staff.map(p => {
            const cells = cellsOf(sheet, p.id, days);
            const locks = locksOf(sheet, p.id, days);
            return cells.map((v, d) => {
                const value = v === null ? undefined : index.get(v);
                return value !== undefined && (locks[d] || value === LEAVE) ? value : null;
            });
        }),
        prevLast: carry.last,
        prevStreak: carry.streak,
    };
}

/** 目前的表 → 引擎的格子（給 `checkRoster`）。不認得的班別／假別（被刪掉的）當成空格 */
export function gridOf(save: RosterSave, sheet: Sheet | undefined): (number | null)[][] {
    const days = monthDays(save.month);
    const index = cellIndex(save);
    return save.staff.map(p => cellsOf(sheet, p.id, days).map(v => (v === null ? null : (index.get(v) ?? null))));
}

/** 引擎的結果寫回表上（只動沒鎖的格子；請假格引擎原樣傳回，也不動） */
export function applySolution(save: RosterSave, sheet: Sheet, grid: number[][]): Sheet {
    const days = monthDays(save.month);
    const ids = [OFF_ID, ...save.shifts.map(s => s.id)];
    const cells: Sheet["cells"] = { ...sheet.cells };
    save.staff.forEach((p, i) => {
        const locks = locksOf(sheet, p.id, days);
        const current = cellsOf(sheet, p.id, days);
        cells[p.id] = current.map((v, d) => (locks[d] || grid[i][d] === LEAVE ? v : ids[grid[i][d]]));
    });
    return { ...sheet, cells };
}

/** 有空格（還沒排）的格子數 */
export function emptyCount(grid: (number | null)[][]): number {
    return grid.reduce((sum, row) => sum + row.filter(v => v === null).length, 0);
}

/** 違反規則的格子（畫面上標色）：`"人-天"` */
export function issueCells(issues: Issue[]): Set<string> {
    const set = new Set<string>();
    for (const issue of issues) {
        if (issue.kind === "denied") {
            set.add(`${issue.person}-${issue.day}`);
        } else if (issue.kind === "transition") {
            if (issue.day > 0) set.add(`${issue.person}-${issue.day - 1}`);
            set.add(`${issue.person}-${issue.day}`);
        } else if (issue.kind === "streak") {
            const end = issue.day + issue.length - (issue.carried ?? 0);
            for (let d = issue.day; d < end; d++) set.add(`${issue.person}-${d}`);
        }
    }
    return set;
}

// ---------- 讀檔 ----------

/**
 * 姓名或代碼正打到一半：清空了（離開欄位才補預設值），或輸入法組字中暫時超過字數上限
 * （`maxLength` 不擋組字，注音「ㄅㄞˊㄅㄢ」就 5 個字）。這時存下去，`parseSave` 會整份不收
 */
export function hasUnfinishedField(save: RosterSave): boolean {
    const bad = (value: string, max: number) => text(value, max) === null;
    return (
        save.staff.some(p => !p.name || bad(p.name, MAX_STAFF_NAME_LEN)) ||
        [...save.shifts, ...save.leaves].some(s => !s.code || bad(s.code, MAX_CODE_LEN) || bad(s.name, MAX_SHIFT_NAME_LEN)) ||
        bad(save.title, MAX_TITLE_LEN)
    );
}

/** 自訂班別的預設代碼：從 `from` 起第一個沒人用的數字（刪過班別後用個數編號會重複，表上分不出是哪一班） */
export function freeShiftCode(shifts: ShiftDef[], from: number): string {
    let n = from;
    while (shifts.some(s => s.code === String(n))) n++;
    return String(n);
}

function int(value: unknown, min: number, max: number): number | null {
    return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function text(value: unknown, max: number): string | null {
    return typeof value === "string" && [...value].length <= max ? value : null;
}

function parseShift(raw: unknown): ShiftDef | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const id = text(r.id, 40);
    const code = text(r.code, MAX_CODE_LEN);
    const name = text(r.name, MAX_SHIFT_NAME_LEN);
    const weekday = int(r.weekday, 0, MAX_NEED);
    const holiday = int(r.holiday, 0, MAX_NEED);
    if (!id || id === OFF_ID || !code || name === null || weekday === null || holiday === null) return null;
    return { id, code, name, weekday, holiday };
}

function parseLeave(raw: unknown): LeaveDef | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const id = text(r.id, 40);
    const code = text(r.code, MAX_CODE_LEN);
    const name = text(r.name, MAX_SHIFT_NAME_LEN);
    if (!id || id === OFF_ID || !code || name === null) return null;
    return { id, code, name };
}

function parseStaff(raw: unknown, days: number): StaffDef | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const id = text(r.id, 40);
    const name = text(r.name, MAX_STAFF_NAME_LEN);
    const offTarget = r.offTarget === null ? null : int(r.offTarget, 0, days);
    if (!id || !name || (r.offTarget !== null && offTarget === null) || !Array.isArray(r.denied)) return null;
    return { id, name, offTarget, denied: r.denied.filter((d): d is string => typeof d === "string") };
}

function parseSheet(raw: unknown): Sheet | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
    const cellsRaw = record(r.cells);
    const locksRaw = record(r.locks);
    const holidaysRaw = record(r.holidays);
    if (!cellsRaw || !locksRaw || !holidaysRaw) return null;
    const cells: Sheet["cells"] = {};
    for (const [id, row] of Object.entries(cellsRaw)) {
        if (!Array.isArray(row)) return null;
        cells[id] = row.slice(0, 31).map(v => (typeof v === "string" ? v : null));
    }
    const locks: Sheet["locks"] = {};
    for (const [id, row] of Object.entries(locksRaw)) {
        if (!Array.isArray(row)) return null;
        locks[id] = row.slice(0, 31).map(v => v === true);
    }
    const holidays: Sheet["holidays"] = {};
    for (const [day, flag] of Object.entries(holidaysRaw)) {
        if (typeof flag === "boolean" && int(Number(day), 0, 30) !== null) holidays[day] = flag;
    }
    return { cells, locks, holidays };
}

/**
 * 讀存檔（localStorage 或使用者匯入的備份檔）。結構不對回 null —— 呼叫端要顯示「無法讀取」，
 * 不能默默換成空白存檔再存回去（會把使用者辛苦排的表蓋掉）。
 * `defaultLeaves` 給第 1 版存檔補假別用（那時還沒有假別）。
 */
export function parseSave(raw: unknown, defaultLeaves: LeaveDef[]): RosterSave | null {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    if ((r.version !== 1 && r.version !== SAVE_VERSION) || !isMonth(r.month)) return null;
    if (!Array.isArray(r.shifts) || !Array.isArray(r.staff) || !Array.isArray(r.forbidden)) return null;

    const shifts = r.shifts.map(parseShift);
    if (!shifts.length || shifts.length > MAX_SHIFTS || shifts.some(s => !s)) return null;
    let leaves: (LeaveDef | null)[] = defaultLeaves.map(l => ({ ...l }));
    if (r.version !== 1) {
        if (!Array.isArray(r.leaves)) return null;
        leaves = r.leaves.map(parseLeave);
    }
    if (leaves.length > MAX_LEAVES || leaves.some(l => !l)) return null;
    // 格子只存 id：班別、假別、休的 id 撞在一起就分不出是哪個
    const ids = [OFF_ID, ...shifts.map(s => s!.id), ...leaves.map(l => l!.id)];
    if (new Set(ids).size !== ids.length) return null;
    const staff = r.staff.map(s => parseStaff(s, 31));
    if (staff.length > MAX_STAFF || staff.some(s => !s)) return null;
    const maxConsecutive = int(r.maxConsecutive, 1, 31);
    const offDefault = r.offDefault === null ? null : int(r.offDefault, 0, 31);
    const title = text(r.title, MAX_TITLE_LEN);
    if (maxConsecutive === null || (r.offDefault !== null && offDefault === null) || title === null) return null;

    if (!r.sheets || typeof r.sheets !== "object" || Array.isArray(r.sheets)) return null;
    const sheets: Record<string, Sheet> = {};
    for (const [month, value] of Object.entries(r.sheets)) {
        const sheet = parseSheet(value);
        if (!isMonth(month) || !sheet) return null;
        sheets[month] = sheet;
    }

    return {
        version: SAVE_VERSION,
        shifts: shifts as ShiftDef[],
        leaves: leaves as LeaveDef[],
        staff: staff as StaffDef[],
        forbidden: r.forbidden.filter((f): f is string => typeof f === "string"),
        maxConsecutive,
        offDefault,
        title,
        month: r.month,
        sheets,
    };
}
