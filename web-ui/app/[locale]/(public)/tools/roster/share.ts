/**
 * 分享連結：整個月的班表壓進網址的 `#` 後面，`/tools/roster/view` 讀出來顯示唯讀表。
 *
 * **為什麼放 `#` 而不是存伺服器**：`#` 之後的內容瀏覽器不會送出（不進 request、nginx log、Referer），
 * 「資料不上傳」的承諾不變，也不用後端表、migration、過期清理。代價是連結是快照：改了班要重新複製。
 *
 * 格式：`2.` + base64url(deflate-raw(JSON))。前綴是版本，格式改了要換前綴並保留舊版解碼（連結可能已經傳出去）。
 * 版本紀錄：`1.`（2026-12-21）→ `2.`（2026-12-22）加假別 `l`；`1.` 照樣讀，當成沒有假別。
 * 名稱在分享端就解析成字（預設班別名稱跟著分享者的語系），看的人看到的代碼與排班的人一致。
 */
import {
    cellsOf,
    holidayFlags,
    isMonth,
    MAX_CODE_LEN,
    MAX_LEAVES,
    MAX_SHIFT_NAME_LEN,
    MAX_SHIFTS,
    MAX_STAFF,
    MAX_TITLE_LEN,
    monthDate,
    monthDays,
    OFF_ID,
    type RosterSave,
    type Sheet,
} from "./model";
import type { PrintData } from "./print";

/** 格子值：0 = 未排、1 = 休、2 起 = shifts[value - 2]、再往後 = leaves[value - 2 - shifts.length] */
export interface SharedRoster {
    title: string;
    month: string;
    shifts: { code: string; name: string }[];
    leaves: { code: string; name: string }[];
    off: { code: string; name: string };
    staff: string[];
    cells: number[][];
    holidays: boolean[];
}

const PREFIX = "2.";
const LEGACY_PREFIX = "1.";
/** 60 人 × 31 天也遠低於這些上限；擋的是亂貼的超長網址與解壓炸彈 */
const MAX_ENCODED = 40_000;
const MAX_JSON_BYTES = 256 * 1024;
/** 存檔的人員姓名上限算的是字元，這裡的 length 算 UTF-16（罕用字與 emoji 一字算 2），所以放寬一倍 */
const MAX_NAME_LEN = 40;

interface Wire {
    t: string;
    m: string;
    s: [string, string][];
    /** 第 1 版沒有 */
    l?: [string, string][];
    o: [string, string];
    n: string[];
    /** 每人一段、每天一個字元（'0' 起算，最大 1 + 6 班 + 8 假 = '?'；都不是 JSON 要跳脫的字），接成一條 */
    c: string;
    /** 每天一個字元，'1' = 假日 */
    h: string;
}

function toBase64Url(bytes: Uint8Array): string {
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array | null {
    if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
    try {
        const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
        return Uint8Array.from(binary, ch => ch.charCodeAt(0));
    } catch {
        return null;
    }
}

async function deflate(bytes: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 解壓到超過上限就放棄，不整個讀進記憶體 */
async function inflate(bytes: Uint8Array, limit: number): Promise<Uint8Array | null> {
    const reader = new Blob([bytes as Uint8Array<ArrayBuffer>])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > limit) {
                await reader.cancel();
                return null;
            }
            chunks.push(value);
        }
    } catch {
        return null;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}

export async function encodeShared(shared: SharedRoster): Promise<string> {
    const wire: Wire = {
        t: shared.title,
        m: shared.month,
        s: shared.shifts.map(s => [s.code, s.name]),
        l: shared.leaves.map(l => [l.code, l.name]),
        o: [shared.off.code, shared.off.name],
        n: shared.staff,
        // 不能直接 join 數字：第 10 種以後會變成兩個字元，整條錯位、連結打不開
        c: shared.cells.map(row => row.map(v => String.fromCharCode(48 + v)).join("")).join(""),
        h: shared.holidays.map(h => (h ? "1" : "0")).join(""),
    };
    return PREFIX + toBase64Url(await deflate(new TextEncoder().encode(JSON.stringify(wire))));
}

const isText = (value: unknown, max: number, min = 0): value is string =>
    typeof value === "string" && value.length >= min && value.length <= max;

const isPair = (value: unknown): value is [string, string] =>
    Array.isArray(value) && value.length === 2 && isText(value[0], MAX_CODE_LEN, 1) && isText(value[1], MAX_SHIFT_NAME_LEN);

/** 嚴格驗證：連結可能被截斷或亂改，任何一處不對就整份不收。`version` 1 沒有假別 */
export function parseShared(raw: unknown, version = 2): SharedRoster | null {
    if (typeof raw !== "object" || raw === null) return null;
    const w = raw as Partial<Wire>;
    if (!isText(w.t, MAX_TITLE_LEN) || !isMonth(w.m)) return null;
    if (!Array.isArray(w.s) || w.s.length < 1 || w.s.length > MAX_SHIFTS || !w.s.every(isPair)) return null;
    const leaves = version === 1 ? [] : w.l;
    if (!Array.isArray(leaves) || leaves.length > MAX_LEAVES || !leaves.every(isPair)) return null;
    if (!isPair(w.o)) return null;
    if (!Array.isArray(w.n) || w.n.length < 1 || w.n.length > MAX_STAFF || !w.n.every(n => isText(n, MAX_NAME_LEN))) return null;
    const days = monthDays(w.m);
    if (!isText(w.h, days, days) || !/^[01]*$/.test(w.h)) return null;
    if (!isText(w.c, w.n.length * days, w.n.length * days)) return null;
    const maxValue = 1 + w.s.length + leaves.length;
    const values = Array.from(w.c, ch => ch.charCodeAt(0) - 48);
    if (values.some(v => v < 0 || v > maxValue)) return null;
    return {
        title: w.t,
        month: w.m,
        shifts: w.s.map(([code, name]) => ({ code, name })),
        leaves: leaves.map(([code, name]) => ({ code, name })),
        off: { code: w.o[0], name: w.o[1] },
        staff: w.n,
        cells: w.n.map((_, p) => values.slice(p * days, (p + 1) * days)),
        holidays: Array.from(w.h, ch => ch === "1"),
    };
}

/** 接受整段 `location.hash`（有沒有 `#` 都可以）；壞掉、截斷、版本不認得都回 null */
export async function decodeShared(hash: string): Promise<SharedRoster | null> {
    const text = hash.replace(/^#/, "");
    const version = text.startsWith(PREFIX) ? 2 : text.startsWith(LEGACY_PREFIX) ? 1 : 0;
    if (!version || text.length > MAX_ENCODED) return null;
    const bytes = fromBase64Url(text.slice(PREFIX.length));
    if (!bytes) return null;
    const json = await inflate(bytes, MAX_JSON_BYTES);
    if (!json) return null;
    try {
        return parseShared(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)), version);
    } catch {
        return null;
    }
}

/** 目前月份的表轉成分享格式；名稱由呼叫端解析好（預設班別名稱走 i18n） */
export function toShared(
    save: RosterSave,
    sheet: Sheet | undefined,
    names: { staff: string[]; shift: (id: string) => string; offCode: string; offName: string },
): SharedRoster {
    const days = monthDays(save.month);
    const valueOf = (v: string | null) => {
        if (v === null) return 0;
        if (v === OFF_ID) return 1;
        const shift = save.shifts.findIndex(s => s.id === v);
        if (shift >= 0) return shift + 2;
        const leave = save.leaves.findIndex(l => l.id === v);
        return leave < 0 ? 0 : save.shifts.length + leave + 2;
    };
    return {
        title: save.title.trim(),
        month: save.month,
        shifts: save.shifts.map(s => ({ code: s.code, name: names.shift(s.id) })),
        leaves: save.leaves.map(l => ({ code: l.code, name: l.name || l.code })),
        off: { code: names.offCode, name: names.offName },
        staff: names.staff,
        cells: save.staff.map(p => cellsOf(sheet, p.id, days).map(valueOf)),
        holidays: holidayFlags(sheet, save.month),
    };
}

export interface ViewLabels {
    lang: string;
    /** 表頭整行，例如「放射科 2027年1月 班表」 */
    heading: string;
    staffHeader: string;
    /** 每人請假天數那一欄的表頭（有假別才有這欄） */
    leaveHeader: string;
    footerLabel: (code: string) => string;
}

/** 唯讀檢視與列印共用同一份資料：分享出去看到的就是印出來的那張 */
export function toPrintData(shared: SharedRoster, labels: ViewLabels): PrintData {
    const weekday = new Intl.DateTimeFormat(labels.lang, { weekday: "narrow", timeZone: "UTC" });
    const marks = [shared.off, ...shared.shifts, ...shared.leaves];
    const codeOf = (v: number) => (v === 0 ? "" : (marks[v - 1]?.code ?? ""));
    const count = (row: number[], v: number) => row.filter(x => x === v).length;
    const firstLeave = shared.shifts.length + 2;
    const hasLeaves = shared.leaves.length > 0;
    return {
        lang: labels.lang,
        title: labels.heading,
        staffHeader: labels.staffHeader,
        columns: shared.holidays.map((holiday, d) => ({
            day: String(d + 1),
            weekday: weekday.format(monthDate(shared.month, d)),
            holiday,
        })),
        rows: shared.staff.map((name, p) => {
            const row = shared.cells[p];
            return {
                name,
                cells: row.map(codeOf),
                totals: [
                    ...shared.shifts.map((_, si) => String(count(row, si + 2))),
                    String(count(row, 1)),
                    ...(hasLeaves ? [String(row.filter(v => v >= firstLeave).length)] : []),
                ],
            };
        }),
        totalHeaders: [...shared.shifts.map(s => s.code), shared.off.code, ...(hasLeaves ? [labels.leaveHeader] : [])],
        footer: shared.shifts.map((s, si) => ({
            label: labels.footerLabel(s.code),
            cells: shared.holidays.map((_, d) => String(shared.cells.filter(row => row[d] === si + 2).length)),
        })),
        legend: [...shared.shifts, shared.off, ...shared.leaves].map(s => `${s.code} = ${s.name}`).join("　"),
    };
}
