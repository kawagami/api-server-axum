// 選題：自由練習隨機挑，每日一題由日期決定（純函式，全站同一天同一盤）。

import type { Difficulty } from './grid';
import { decodePuzzle } from './codec';
import { PUZZLES } from './puzzles';
import { createRng, hashSeed } from './rng';
import { transform } from './transform';

/** 週日到週六：週一最簡單，週日最難 */
const DAILY_DIFFICULTY: readonly Difficulty[] = ['expert', 'easy', 'medium', 'medium', 'medium', 'hard', 'hard'];

/** `YYYY-MM-DD` → 1970-01-01 起的天數；不是真的日期回 null */
export function dayNumber(date: string): number | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const ms = Date.parse(`${date}T00:00:00Z`);
    return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== date ? null : ms / 86_400_000;
}

export function dailyDifficulty(date: string): Difficulty {
    // 1970-01-01 是週四
    return DAILY_DIFFICULTY[((dayNumber(date) ?? 0) + 4) % 7];
}

export function freePuzzle(difficulty: Difficulty, seed: number): number[] {
    const rng = createRng(seed);
    const list = PUZZLES[difficulty];
    return transform(decodePuzzle(list[rng.int(list.length)]), rng);
}

export function dailyPuzzle(date: string): { difficulty: Difficulty; puzzle: number[] } {
    const difficulty = dailyDifficulty(date);
    return { difficulty, puzzle: freePuzzle(difficulty, hashSeed(`sudoku:${date}`)) };
}
