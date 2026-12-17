import { describe, expect, it } from 'vitest';
import { CELLS, DIFFICULTIES, UNITS, bit, candidatesOf, conflictsOf } from './grid';
import { decodePuzzle, encodePuzzle, fromDigits, toDigits } from './codec';
import { PUZZLES } from './puzzles';
import { dailyDifficulty, dailyPuzzle, dayNumber, freePuzzle } from './pick';
import { emptyRecords, recordWin, streakOf } from './records';
import { createRng, hashSeed } from './rng';
import { newSave, parseSave, serializeSave } from './save';
import { solveUnique } from './solver';
import { erase, fillNotes, findHint, newGame, placeDigit, remainingOf, restart, soundOf, toggleNote, undo, type Game } from './state';
import { TECHNIQUES, gradeOf, hardestTechnique, nextStep } from './techniques';
import { transform } from './transform';

const game = (seed = 1): Game => newGame('free', null, 'easy', freePuzzle('easy', seed))!;
const blanks = (g: Game) => g.values.flatMap((v, i) => (v ? [] : [i]));
/** 填到只剩 left 格 */
const fillUntil = (g: Game, left: number): Game =>
    blanks(g).slice(left).reduce((s, i) => placeDigit(s, i, s.solution[i]), g);

describe('題庫', () => {
    it.each(DIFFICULTIES)('%s：200 題不重複、都是唯一解、難度與標示相符', d => {
        expect(new Set(PUZZLES[d]).size).toBe(200);
        for (const text of PUZZLES[d]) {
            const puzzle = decodePuzzle(text);
            expect(encodePuzzle(puzzle)).toBe(text);
            expect(solveUnique(puzzle)).not.toBeNull();
            expect(gradeOf(puzzle)).toBe(d);
        }
    });

    it('變形後仍是唯一解、難度不變', () => {
        for (const d of DIFFICULTIES) {
            for (let seed = 0; seed < 40; seed++) {
                const puzzle = freePuzzle(d, seed);
                expect(solveUnique(puzzle)).not.toBeNull();
                expect(gradeOf(puzzle)).toBe(d);
            }
        }
    });

    it('變形真的會換盤面', () => {
        const base = decodePuzzle(PUZZLES.easy[0]);
        expect(new Set(Array.from({ length: 20 }, (_, s) => toDigits(transform(base, createRng(s))))).size).toBe(20);
    });
});

describe('解題器', () => {
    it('無解、多解都回 null；答案每個單位都是 1–9', () => {
        expect(solveUnique(new Array(CELLS).fill(0))).toBeNull();
        expect(solveUnique([5, 5, ...new Array(79).fill(0)])).toBeNull();
        const s = game().solution;
        for (const unit of UNITS) expect(unit.map(i => s[i]).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    });
});

describe('每日一題', () => {
    it('同一天同一題，隔天不同', () => {
        expect(dailyPuzzle('2026-12-17')).toEqual(dailyPuzzle('2026-12-17'));
        expect(dailyPuzzle('2026-12-17').puzzle).not.toEqual(dailyPuzzle('2026-12-18').puzzle);
    });

    // 釘住輸出：rng / transform / 題庫 / 星期表任何一個變了，當天前後載入的人會拿到不同題目
    it('演算法沒有改變', () => {
        expect(hashSeed('sudoku:2026-12-17')).toMatchInlineSnapshot(`1388986755`);
        expect(toDigits(dailyPuzzle('2026-12-17').puzzle)).toMatchInlineSnapshot(`"008960500500403000000025809800100002041302070020040100070200000004010300100630000"`);
    });

    it('週一最簡單、週日最難', () => {
        expect(dailyDifficulty('2026-12-14')).toBe('easy');
        expect(dailyDifficulty('2026-12-17')).toBe('medium');
        expect(dailyDifficulty('2026-12-20')).toBe('expert');
    });

    it('dayNumber 只收真的日期', () => {
        expect(dayNumber('1970-01-02')).toBe(1);
        expect(dayNumber('2026-02-30')).toBeNull();
        expect(dayNumber('nope')).toBeNull();
    });

    it('連續天數：今天還沒做不歸零，中斷就重算', () => {
        const r = { ms: 1, hints: 0 };
        const daily = { '2026-12-12': r, '2026-12-14': r, '2026-12-15': r, '2026-12-16': r };
        expect(streakOf(daily, '2026-12-17')).toBe(3);
        expect(streakOf({ ...daily, '2026-12-17': r }, '2026-12-17')).toBe(4);
        expect(streakOf(daily, '2026-12-18')).toBe(0);
        expect(streakOf({ '2026-12-31': r, '2027-01-01': r }, '2027-01-01')).toBe(2);
    });
});

describe('操作', () => {
    it('題目給的格子不能改', () => {
        const g = game();
        const given = g.givens.findIndex(v => v > 0);
        expect(placeDigit(g, given, 1)).toBe(g);
        expect(toggleNote(g, given, 1)).toBe(g);
        expect(erase(g, given)).toBe(g);
    });

    it('填數字會劃掉相關格子的筆記，復原時一起回來', () => {
        const g = game();
        const unit = UNITS.find(u => u.filter(i => !g.values[i]).length >= 2)!;
        const [a, b] = unit.filter(i => !g.values[i]);
        const noted = toggleNote(toggleNote(g, b, 3), b, 4);
        const placed = placeDigit(noted, a, 3);
        expect(placed.notes[b]).toBe(bit(4));
        const back = undo(placed);
        expect(back.notes[b]).toBe(bit(3) | bit(4));
        expect(back.values).toEqual(g.values);
    });

    it('同樣的數字再填一次 = 擦掉；重複的數字標成衝突', () => {
        const g = game();
        const a = blanks(g)[0];
        const dup = g.values.find((v, i) => v > 0 && Math.floor(i / 9) === Math.floor(a / 9))!;
        const bad = placeDigit(g, a, dup);
        expect(conflictsOf(bad.values).has(a)).toBe(true);
        expect(placeDigit(bad, a, dup).values).toEqual(g.values);
    });

    it('全部填對才算完成，完成後不能再動', () => {
        const g = fillUntil(game(), 1);
        expect(g.done).toBe(false);
        const cell = blanks(g)[0];
        const done = placeDigit(g, cell, g.solution[cell]);
        expect(done.done).toBe(true);
        expect(undo(done)).toBe(done);
        expect(restart(done)).toBe(done);
        expect(remainingOf(done.values)).toEqual(new Array(9).fill(0));
    });

    it('重來不會洗掉時間與提示次數', () => {
        const g = { ...fillUntil(game(), 5), elapsedMs: 9000, hints: 2 };
        expect(restart(g)).toMatchObject({ values: g.givens, undo: [], elapsedMs: 9000, hints: 2 });
    });
});

describe('自動筆記', () => {
    it('空格寫上規則允許的數字，蓋掉舊筆記，一次復原回來', () => {
        const g = game();
        const cell = blanks(g)[0];
        const noted = toggleNote(g, cell, 1);
        const filled = fillNotes(noted);
        const cands = candidatesOf(g.values);
        expect(blanks(g).every(i => filled.notes[i] === cands[i])).toBe(true);
        expect(g.givens.every((v, i) => !v || filled.notes[i] === 0)).toBe(true);
        expect(filled.hints).toBe(0);
        expect(undo(filled).notes).toEqual(noted.notes);
        expect(fillNotes(filled)).toBe(filled);
    });

    it('答案一定在筆記裡（沒填錯時）', () => {
        const g = fillNotes(fillUntil(game(3), 20));
        expect(blanks(g).every(i => g.notes[i] & bit(g.solution[i]))).toBe(true);
    });
});

describe('音效', () => {
    const play = (g: Game, cell: number, digit: number) => soundOf(g, placeDigit(g, cell, digit), cell);

    it('筆記、擦除、重複、完成各有各的聲音', () => {
        const g = game();
        const cell = blanks(g)[0];
        expect(soundOf(g, toggleNote(g, cell, 1), cell)).toBe('note');
        const dup = g.values.find((v, i) => v > 0 && Math.floor(i / 9) === Math.floor(cell / 9))!;
        expect(play(g, cell, dup)).toBe('conflict');
        const placed = placeDigit(g, cell, g.solution[cell]);
        expect(soundOf(placed, erase(placed, cell), cell)).toBe('erase');
        const last = fillUntil(g, 1);
        expect(play(last, blanks(last)[0], last.solution[blanks(last)[0]])).toBe('win');
    });

    it('填滿一個單位才有完成音', () => {
        const g = game();
        const unit = UNITS.find(u => u.filter(i => !g.values[i]).length >= 3)!;
        const open = unit.filter(i => !g.values[i]);
        const most = open.slice(1).reduce((s, i) => placeDigit(s, i, s.solution[i]), g);
        expect(play(most, open[0], g.solution[open[0]])).toBe('complete');
    });

    it('不洩漏答案：填錯但沒有重複時，聲音和填對一樣', () => {
        let checked = 0;
        for (let seed = 0; seed < 20; seed++) {
            const g = newGame('free', null, 'expert', freePuzzle('expert', seed))!;
            for (const cell of blanks(g)) {
                for (let d = 1; d <= 9; d++) {
                    if (d === g.solution[cell] || conflictsOf(placeDigit(g, cell, d).values).size > 0) continue;
                    expect(['place', 'complete']).toContain(play(g, cell, d));
                    checked++;
                }
            }
        }
        expect(checked).toBeGreaterThan(500);
    });
});

describe('提示', () => {
    it('有填錯先指出錯的那格', () => {
        const g = game();
        const cell = blanks(g)[0];
        expect(findHint(placeDigit(g, cell, g.solution[cell] % 9 + 1))).toEqual({ kind: 'wrong', cell });
    });

    it('照著提示一路填得完，每一步都是對的', () => {
        for (const d of DIFFICULTIES) {
            for (let seed = 0; seed < 15; seed++) {
                let g = newGame('free', null, d, freePuzzle(d, seed))!;
                while (!g.done) {
                    const hint = findHint(g);
                    if (hint?.kind !== 'place') throw new Error(`${d} ${seed} 沒有提示`);
                    expect(hint.digit).toBe(g.solution[hint.cell]);
                    g = placeDigit(g, hint.cell, hint.digit);
                }
            }
        }
    });

    it('玩家先填對任意幾格之後，仍然找得到下一步', () => {
        const rng = createRng(7);
        for (let n = 0; n < 200; n++) {
            const g = newGame('free', null, 'expert', freePuzzle('expert', n))!;
            const open = rng.shuffle(blanks(g));
            const values = [...g.values];
            for (const i of open.slice(0, rng.int(open.length - 1))) values[i] = g.solution[i];
            const step = nextStep(values);
            expect(step && step.digit === g.solution[step.cell]).toBe(true);
        }
    });

    it('每一種技巧在題庫裡都真的用得到', () => {
        const used = new Set([...PUZZLES.easy, ...PUZZLES.hard, ...PUZZLES.expert].map(p => hardestTechnique(decodePuzzle(p))));
        // 唯一餘數不是任何一題的門檻也沒關係，其餘每種都要有題目非它不可
        expect(TECHNIQUES.filter(t => !used.has(t) && t !== 'hiddenSingle' && t !== 'nakedSingle')).toEqual([]);
    });
});

describe('紀錄', () => {
    it('用過提示算完成但不進最佳時間，變慢不覆蓋', () => {
        const g = { ...game(), done: true, elapsedMs: 5000 };
        const a = recordWin(emptyRecords(), { ...g, hints: 1 });
        expect([a.completed.easy, a.best.easy]).toEqual([1, null]);
        const b = recordWin(a, g);
        expect(b.best.easy).toBe(5000);
        const c = recordWin(b, { ...g, elapsedMs: 6000 });
        expect([c.completed.easy, c.best.easy]).toEqual([3, 5000]);
        expect(c.best).toBe(b.best);
    });

    it('每日一題的成績記在題目那天', () => {
        const g = { ...game(), mode: 'daily' as const, date: '2026-12-16', elapsedMs: 5000 };
        expect(recordWin(emptyRecords(), g).daily).toEqual({ '2026-12-16': { ms: 5000, hints: 0 } });
    });
});

describe('存檔', () => {
    const sample = () => {
        const save = newSave();
        const g = game();
        const [a, b] = blanks(g);
        const { difficulty, puzzle } = dailyPuzzle('2026-12-17');
        save.games.free = { ...toggleNote(placeDigit(g, a, g.solution[a]), b, 5), elapsedMs: 1234, hints: 1 };
        save.games.daily = newGame('daily', '2026-12-17', difficulty, puzzle);
        save.records = recordWin(save.records, { ...g, elapsedMs: 5000 });
        return save;
    };

    it('存了再讀完全一樣，且檔案裡沒有答案', () => {
        const save = sample();
        const text = serializeSave(save);
        expect(parseSave(text)).toEqual(save);
        expect(text).not.toContain(toDigits(save.games.free!.solution));
    });

    it('壞掉或比較新的存檔回 null', () => {
        const text = serializeSave(sample());
        const broken = (edit: (o: ReturnType<typeof JSON.parse>) => void) => {
            const o = JSON.parse(text);
            edit(o);
            return parseSave(JSON.stringify(o));
        };
        expect(parseSave('')).toBeNull();
        expect(parseSave('null')).toBeNull();
        expect(broken(o => { o.version = 99; })).toBeNull();
        expect(broken(o => { o.games.free.givens = '0'.repeat(81); })).toBeNull();
        expect(broken(o => { o.games.free.values = '0'.repeat(81); })).toBeNull();
        expect(broken(o => { o.games.free.notes.pop(); })).toBeNull();
        expect(broken(o => { o.games.free.undo = [[[99, 0, 0]]]; })).toBeNull();
        expect(broken(o => { o.games.daily.date = 'x'; })).toBeNull();
        expect(broken(o => { delete o.games.daily; })).toBeNull();
        expect(broken(o => { o.records.best.easy = '1'; })).toBeNull();
        expect(broken(() => {})).not.toBeNull();
    });

    it('fromDigits 只收 81 個數字', () => {
        expect(fromDigits('1'.repeat(80))).toBeNull();
        expect(fromDigits(null)).toBeNull();
        expect(fromDigits('0'.repeat(81))).toHaveLength(81);
    });
});
