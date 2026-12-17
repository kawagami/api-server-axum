// 存檔格式與讀檔驗證。只處理字串 ↔ 物件，讀寫 localStorage 在 sudoku-storage.ts。
// 格式改了：SAVE_VERSION 加一、在 parseSave 補舊版 → 新版的轉換，並加測試。

import { ALL, CELLS, DIFFICULTIES, type Difficulty } from './grid';
import { fromDigits, toDigits } from './codec';
import { dayNumber } from './pick';
import { emptyRecords, type Records } from './records';
import { newGame, type Game, type Mode, type UndoEntry } from './state';

export const SAVE_VERSION = 1;

export interface SaveFile {
    version: typeof SAVE_VERSION;
    /** 每次寫入 +1；多分頁時用來判斷誰的比較新 */
    rev: number;
    /** 兩種模式各留一局，做每日一題不會蓋掉練習中的題目 */
    games: Record<Mode, Game | null>;
    records: Records;
}

export const newSave = (): SaveFile => ({ version: SAVE_VERSION, rev: 0, games: { free: null, daily: null }, records: emptyRecords() });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isIntIn = (v: unknown, max: number): v is number => isCount(v) && Number.isInteger(v) && v <= max;
const isDifficulty = (v: unknown): v is Difficulty => (DIFFICULTIES as readonly unknown[]).includes(v);

const isUndo = (v: unknown): v is UndoEntry[] => Array.isArray(v) && v.every(entry => Array.isArray(entry)
    && entry.every(c => Array.isArray(c) && c.length === 3 && isIntIn(c[0], CELLS - 1) && isIntIn(c[1], 9) && isIntIn(c[2], ALL)));

/** 答案不存（重算），存檔裡看不到解答；done 也由盤面推得 */
function packGame(g: Game) {
    return {
        date: g.date, difficulty: g.difficulty, givens: toDigits(g.givens), values: toDigits(g.values),
        notes: g.notes, undo: g.undo, elapsedMs: g.elapsedMs, hints: g.hints,
    };
}

/** undefined = 格式不對 */
function unpackGame(mode: Mode, v: unknown): Game | null | undefined {
    if (v === null) return null;
    if (!isObj(v) || !isDifficulty(v.difficulty) || !isCount(v.elapsedMs) || !isCount(v.hints) || !isUndo(v.undo)) return undefined;
    const { date, notes } = v;
    if (mode === 'free' ? date !== null : typeof date !== 'string' || dayNumber(date) === null) return undefined;
    if (!Array.isArray(notes) || notes.length !== CELLS || !notes.every(n => isIntIn(n, ALL))) return undefined;
    const givens = fromDigits(v.givens);
    const values = fromDigits(v.values);
    if (!givens || !values || givens.some((d, i) => d !== 0 && d !== values[i])) return undefined;
    const game = newGame(mode, date as string | null, v.difficulty, givens);
    if (!game) return undefined;
    return {
        ...game, values, notes, undo: v.undo, elapsedMs: v.elapsedMs, hints: v.hints,
        done: values.every((d, i) => d === game.solution[i]),
    };
}

function isRecords(v: unknown): v is Records {
    if (!isObj(v)) return false;
    const { completed, best, daily } = v;
    return isObj(completed) && isObj(best) && isObj(daily)
        && DIFFICULTIES.every(d => isCount(completed[d]) && (best[d] === null || isCount(best[d])))
        && Object.entries(daily).every(([k, r]) => dayNumber(k) !== null && isObj(r) && isCount(r.ms) && isCount(r.hints));
}

export function serializeSave(save: SaveFile): string {
    const { free, daily } = save.games;
    return JSON.stringify({ ...save, games: { free: free && packGame(free), daily: daily && packGame(daily) } });
}

/** 讀不了（壞掉、或比這版程式還新）一律回 null */
export function parseSave(text: string): SaveFile | null {
    let raw: unknown;
    try {
        raw = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isObj(raw) || raw.version !== SAVE_VERSION || !isCount(raw.rev) || !isObj(raw.games) || !isRecords(raw.records)) return null;
    const free = unpackGame('free', raw.games.free);
    const daily = unpackGame('daily', raw.games.daily);
    if (free === undefined || daily === undefined) return null;
    return { version: SAVE_VERSION, rev: raw.rev, games: { free, daily }, records: raw.records };
}
