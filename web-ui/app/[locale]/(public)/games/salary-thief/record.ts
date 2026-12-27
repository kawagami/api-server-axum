// 最高紀錄與自己的月薪，只存在瀏覽器。讀不到或壞掉就當作沒有。
const KEY = "games:salary-thief";
export const MAX_SALARY = 9_999_999;
export interface SalaryRecord { best: number; salary: number }

const amount = (v: unknown, max: number) => (typeof v === "number" && v > 0 && v <= max ? Math.floor(v) : 0);

export function parseRecord(raw: string | null): SalaryRecord {
    try {
        const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
        return { best: amount(v?.best, 1e9), salary: amount(v?.salary, MAX_SALARY) };
    } catch {
        return { best: 0, salary: 0 };
    }
}
export function loadRecord(): SalaryRecord {
    try {
        return parseRecord(localStorage.getItem(KEY));
    } catch {
        return parseRecord(null);
    }
}
export function saveRecord(patch: Partial<SalaryRecord>): SalaryRecord {
    const next = { ...loadRecord(), ...patch };
    try {
        localStorage.setItem(KEY, JSON.stringify(next));
    } catch { /* 瀏覽器不給存就只在這次有效 */ }
    return next;
}
