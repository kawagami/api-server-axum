// 個人紀錄：各難度最佳時間與每日一題。只存在這台裝置的瀏覽器。

import { DIFFICULTIES, type Difficulty } from './grid';
import { dayNumber } from './pick';
import type { Game } from './state';

export interface DailyRecord {
    ms: number;
    hints: number;
}

export interface Records {
    /** 完成過幾題（含每日一題） */
    completed: Record<Difficulty, number>;
    /** 沒用提示的最快時間 */
    best: Record<Difficulty, number | null>;
    /** 台北日期 → 成績 */
    daily: Record<string, DailyRecord>;
}

const perDifficulty = <T>(value: T) => Object.fromEntries(DIFFICULTIES.map(d => [d, value])) as Record<Difficulty, T>;

export const emptyRecords = (): Records => ({ completed: perDifficulty(0), best: perDifficulty<number | null>(null), daily: {} });

/** 有沒有用提示都算完成，但只有沒用提示的才進最佳時間 */
export function recordWin(r: Records, g: Game): Records {
    const { difficulty: d, elapsedMs: ms, hints } = g;
    const best = r.best[d];
    return {
        completed: { ...r.completed, [d]: r.completed[d] + 1 },
        best: hints === 0 && (best === null || ms < best) ? { ...r.best, [d]: ms } : r.best,
        daily: g.date ? { ...r.daily, [g.date]: { ms, hints } } : r.daily,
    };
}

/** 到今天為止連續完成幾天；今天還沒做時從昨天算起（今天做完之前不歸零） */
export function streakOf(daily: Records['daily'], today: string): number {
    const days = new Set(Object.keys(daily).map(dayNumber));
    let day = dayNumber(today);
    if (day === null) return 0;
    if (!days.has(day)) day--;
    let n = 0;
    for (; days.has(day); day--) n++;
    return n;
}
