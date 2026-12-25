// 一局數獨的狀態與玩家操作。操作一律回傳新物件，沒有變化時回傳原物件（store 靠這個判斷要不要存檔）。

import { CELLS, PEERS, SIZE, UNITS, bit, candidatesOf, conflictsOf, type Difficulty } from './grid';
import { solveUnique } from './solver';
import { nextStep, type Placement, type Technique } from './techniques';

export type Mode = 'free' | 'daily';

/** 一次操作前的樣子：[格子, 原本的數字, 原本的筆記] */
export type UndoEntry = [number, number, number][];

export interface Game {
    mode: Mode;
    /** 每日一題的台北日期；自由練習是 null */
    date: string | null;
    difficulty: Difficulty;
    /** 題目，0 = 要填的格子 */
    givens: readonly number[];
    solution: readonly number[];
    values: readonly number[];
    /** 筆記的候選數遮罩 */
    notes: readonly number[];
    undo: readonly UndoEntry[];
    elapsedMs: number;
    hints: number;
    done: boolean;
}

const UNDO_MAX = 300;

/** 題目不是唯一解時回 null（只可能來自壞掉的存檔） */
export function newGame(mode: Mode, date: string | null, difficulty: Difficulty, givens: readonly number[]): Game | null {
    const solution = solveUnique(givens);
    if (!solution) return null;
    return {
        mode, date, difficulty, givens, solution,
        values: givens, notes: new Array<number>(CELLS).fill(0), undo: [], elapsedMs: 0, hints: 0, done: false,
    };
}

const editable = (g: Game, cell: number) => !g.done && g.givens[cell] === 0;

function apply(g: Game, changes: UndoEntry): Game {
    const values = [...g.values];
    const notes = [...g.notes];
    const before: UndoEntry = changes.map(([cell]) => [cell, g.values[cell], g.notes[cell]]);
    for (const [cell, value, note] of changes) {
        values[cell] = value;
        notes[cell] = note;
    }
    return {
        ...g, values, notes,
        undo: [...g.undo, before].slice(-UNDO_MAX),
        done: values.every((v, i) => v === g.solution[i]),
    };
}

/** 填數字：再填一次同樣的數字 = 擦掉。填下去時同列／同行／同宮的筆記會一併劃掉這個數字 */
export function placeDigit(g: Game, cell: number, digit: number): Game {
    if (!editable(g, cell)) return g;
    if (g.values[cell] === digit) return apply(g, [[cell, 0, 0]]);
    const peers = PEERS[cell]
        .filter(p => g.notes[p] & bit(digit))
        .map((p): [number, number, number] => [p, g.values[p], g.notes[p] & ~bit(digit)]);
    return apply(g, [[cell, digit, 0], ...peers]);
}

/** 筆記只能寫在空格 */
export function toggleNote(g: Game, cell: number, digit: number): Game {
    if (!editable(g, cell) || g.values[cell]) return g;
    return apply(g, [[cell, 0, g.notes[cell] ^ bit(digit)]]);
}

/**
 * 一鍵筆記：每個空格換成依規則還能放的數字（原本的筆記蓋掉），一次復原就回來。
 * 只看盤面不看答案，所以不算提示；填錯的數字也照樣排除別人
 */
export function fillNotes(g: Game): Game {
    if (g.done) return g;
    const cands = candidatesOf(g.values);
    const changes = cands.flatMap((mask, i): [number, number, number][] =>
        (g.values[i] === 0 && g.notes[i] !== mask ? [[i, 0, mask]] : []));
    return changes.length ? apply(g, changes) : g;
}

export function erase(g: Game, cell: number): Game {
    if (!editable(g, cell) || (!g.values[cell] && !g.notes[cell])) return g;
    return apply(g, [[cell, 0, 0]]);
}

export function undo(g: Game): Game {
    const last = g.undo.at(-1);
    if (!last || g.done) return g;
    const values = [...g.values];
    const notes = [...g.notes];
    for (const [cell, value, note] of last) {
        values[cell] = value;
        notes[cell] = note;
    }
    return { ...g, values, notes, undo: g.undo.slice(0, -1) };
}

/** 同一題從頭來：時間與提示次數不歸零（否則看完提示重來就變成無提示紀錄） */
export function restart(g: Game): Game {
    if (g.done) return g;
    return { ...g, values: g.givens, notes: new Array<number>(CELLS).fill(0), undo: [] };
}

/** wrong：這格填錯了；place：下一個推得出來的格子（technique 是推到這步的最難技巧） */
export type Hint =
    | { kind: 'wrong'; cell: number }
    | { kind: 'place'; cell: number; digit: number; technique: Technique; unit: number | null };

export function findHint(g: Game): Hint | null {
    if (g.done) return null;
    const wrong = g.values.findIndex((v, i) => v !== 0 && v !== g.solution[i]);
    if (wrong !== -1) return { kind: 'wrong', cell: wrong };
    const step = nextStep(g.values);
    if (!step) return null;
    const { cell, digit, hardest }: Placement & { hardest: Technique } = step;
    return { kind: 'place', cell, digit, technique: hardest, unit: step.technique === hardest ? step.unit : null };
}

/** 各數字還差幾個沒填（索引 0 = 數字 1），不會小於 0 */
export function remainingOf(values: readonly number[]): number[] {
    const left = new Array<number>(SIZE).fill(SIZE);
    for (const v of values) if (v) left[v - 1]--;
    return left.map(n => Math.max(0, n));
}

export type MoveSound = 'place' | 'note' | 'erase' | 'conflict' | 'complete' | 'win';

/**
 * 在 cell 操作之後該出什麼聲音。**只能根據畫面上看得到的事（重複、填滿）判斷，不能拿答案比對**：
 * 對錯聽得出來的話，亂填聽聲音就能解題
 */
export function soundOf(before: Game, after: Game, cell: number): MoveSound {
    if (after.done) return 'win';
    const v = after.values[cell];
    if (v === before.values[cell]) return 'note';
    if (v === 0) return 'erase';
    const conflicts = conflictsOf(after.values);
    if (conflicts.has(cell)) return 'conflict';
    const full = (cells: readonly number[]) => cells.every(i => after.values[i] !== 0 && !conflicts.has(i));
    const sameDigit = after.values.flatMap((x, i) => (x === v ? [i] : []));
    return UNITS.some(u => u.includes(cell) && full(u)) || (sameDigit.length === SIZE && full(sameDigit)) ? 'complete' : 'place';
}
