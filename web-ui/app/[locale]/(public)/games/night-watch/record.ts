// 最佳分數與滑鼠靈敏度，存在瀏覽器。讀不到或壞掉就當作沒有。
const KEY = "games:night-watch";
export const SENSITIVITY = { min: 0.3, max: 2.5, step: 0.1 } as const;
export interface NightWatchRecord { best: number; sensitivity: number }

export function parseRecord(raw: string | null): NightWatchRecord {
    const empty = { best: 0, sensitivity: 1 };
    try {
        const v: unknown = JSON.parse(raw ?? "null");
        if (typeof v !== "object" || v === null) return empty;
        const { best, sensitivity } = v as Record<string, unknown>;
        return {
            best: typeof best === "number" && best > 0 ? Math.floor(best) : 0,
            sensitivity: typeof sensitivity === "number" && sensitivity >= SENSITIVITY.min && sensitivity <= SENSITIVITY.max ? sensitivity : 1,
        };
    } catch {
        return empty;
    }
}
export function loadRecord(): NightWatchRecord {
    try {
        return parseRecord(localStorage.getItem(KEY));
    } catch {
        return parseRecord(null);
    }
}
export function saveRecord(patch: Partial<NightWatchRecord>): NightWatchRecord {
    const next = { ...loadRecord(), ...patch };
    try {
        localStorage.setItem(KEY, JSON.stringify(next));
    } catch { /* 瀏覽器不給存就只在這次有效 */ }
    return next;
}
