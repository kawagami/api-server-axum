"use client";

// 數獨的外部 store：讀寫存檔、計時、多分頁同步，React 端用 useSyncExternalStore 讀快照。
// SSR 與 hydration 時快照固定是 loading，不會 mismatch。

import { useEffect, useState, useSyncExternalStore } from 'react';
import { taipeiDate } from '@/libs/public-datetime';
import { sound } from '../_shared/sound';
import type { Difficulty } from './engine/grid';
import { dailyPuzzle, freePuzzle } from './engine/pick';
import { recordWin } from './engine/records';
import { newSave, type SaveFile } from './engine/save';
import { erase, findHint, newGame, placeDigit, restart, soundOf, fillNotes, toggleNote, undo, type Game, type Hint, type Mode } from './engine/state';
import { discardBrokenSave, isSaveKey, readSave, writeSave } from './sudoku-storage';

export interface SudokuSnapshot {
    status: 'loading' | 'ready' | 'broken';
    save: SaveFile | null;
    /** localStorage 寫不進去（私密模式、容量滿） */
    saveError: boolean;
    /** 台北日期，跨日自動換 */
    today: string;
    /** 正在玩哪一局；null = 選單 */
    playing: Mode | null;
    paused: boolean;
    /** 還沒寫進存檔的經過時間；畫面顯示 = game.elapsedMs + 這個 */
    pendingMs: number;
    hint: Hint | null;
    /** 剛剛完成的這局刷新了最佳時間 */
    newBest: boolean;
}

const LOADING: SudokuSnapshot = {
    status: 'loading', save: null, saveError: false, today: '', playing: null, paused: false, pendingMs: 0, hint: null, newBest: false,
};
const getServerSnapshot = () => LOADING;

/** 兩次計時之間最多算這麼久：電腦睡眠時 timer 停住但沒有 visibilitychange，醒來不能把睡著的時間算進去 */
const MAX_TICK_MS = 2000;

function randomSeed(): number {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0];
}

class SudokuStore {
    private snap: SudokuSnapshot = LOADING;
    private listeners = new Set<() => void>();
    private timer: ReturnType<typeof setInterval> | null = null;
    private lastTick = 0;

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    getSnapshot = () => this.snap;

    private set(patch: Partial<SudokuSnapshot>) {
        this.snap = { ...this.snap, ...patch };
        for (const l of this.listeners) l();
    }

    start() {
        if (this.timer !== null) return;
        const result = readSave();
        const today = taipeiDate();
        if (result.kind === 'broken') this.set({ status: 'broken', today });
        else this.set({ status: 'ready', save: result.kind === 'ok' ? result.save : newSave(), today });
        this.lastTick = Date.now();
        this.timer = setInterval(this.tick, 1000);
        document.addEventListener('visibilitychange', this.onVisibility);
        window.addEventListener('storage', this.onStorage);
        window.addEventListener('pagehide', this.flush);
    }

    stop() {
        if (this.timer === null) return;
        this.flush();
        clearInterval(this.timer);
        this.timer = null;
        document.removeEventListener('visibilitychange', this.onVisibility);
        window.removeEventListener('storage', this.onStorage);
        window.removeEventListener('pagehide', this.flush);
    }

    private current(): Game | null {
        const { playing, save } = this.snap;
        return playing && save ? save.games[playing] : null;
    }

    /** 把上次到現在的時間記到 pendingMs；只有看得到盤面時才算 */
    private tick = () => {
        const now = Date.now();
        const delta = Math.min(Math.max(now - this.lastTick, 0), MAX_TICK_MS);
        this.lastTick = now;
        const patch: Partial<SudokuSnapshot> = {};
        const today = taipeiDate(now);
        if (today !== this.snap.today) patch.today = today;
        const game = this.current();
        if (game && !game.done && !this.snap.paused && document.visibilityState === 'visible') {
            patch.pendingMs = this.snap.pendingMs + delta;
        }
        if (Object.keys(patch).length > 0) this.set(patch);
    };

    /** 把還沒存的時間寫進存檔。平常只在有操作時寫，離開畫面前補這一次 */
    private flush = () => {
        this.tick();
        if (this.snap.pendingMs > 0) this.updateGame(g => ({ ...g }));
    };

    private onVisibility = () => {
        if (document.visibilityState === 'hidden') {
            // 此時 visibilityState 已是 hidden，tick 不會計時；最後不到一秒捨去
            if (this.snap.pendingMs > 0) this.updateGame(g => ({ ...g }));
        }
        this.lastTick = Date.now();
    };

    private onStorage = (e: StorageEvent) => {
        if (isSaveKey(e.key)) this.syncFromStorage();
    };

    /** 其他分頁寫過更新的存檔就採用它（不覆蓋）。回傳 false = 目前這局被換成別的題目了 */
    private syncFromStorage(): boolean {
        const { save, playing } = this.snap;
        if (!save) return true;
        const result = readSave();
        if (result.kind !== 'ok' || result.save.rev <= save.rev) return true;
        const before = playing && save.games[playing];
        const after = playing && result.save.games[playing];
        const same = !!before && !!after && before.givens.every((v, i) => v === after.givens[i]);
        this.set({ save: result.save, hint: null, ...(same ? {} : { pendingMs: 0, newBest: false }) });
        return same;
    }

    private commit(save: SaveFile, patch: Partial<SudokuSnapshot> = {}) {
        const next = { ...save, rev: save.rev + 1 };
        this.set({ ...patch, save: next, saveError: !writeSave(next) });
    }

    /** 對目前這局做一次操作；fn 回傳原物件 = 沒變化、不存檔 */
    private updateGame(fn: (game: Game) => Game, patch: Partial<SudokuSnapshot> = {}) {
        // 題目換了的話這次操作是對舊盤面做的，丟掉
        if (!this.syncFromStorage()) return;
        const { save, playing, pendingMs } = this.snap;
        const game = this.current();
        if (!save || !playing || !game || game.done) return;
        const changed = fn(game);
        if (changed === game) return;
        const next: Game = { ...changed, elapsedMs: game.elapsedMs + pendingMs };
        const records = next.done ? recordWin(save.records, next) : save.records;
        this.commit(
            { ...save, games: { ...save.games, [playing]: next }, records },
            { pendingMs: 0, newBest: next.done && records.best !== save.records.best, ...patch },
        );
    }

    private begin(game: Game | null) {
        this.flush();
        this.syncFromStorage();
        const { save } = this.snap;
        if (!save || !game) return;
        this.commit({ ...save, games: { ...save.games, [game.mode]: game } }, this.entering(game.mode));
    }

    private entering(mode: Mode): Partial<SudokuSnapshot> {
        this.lastTick = Date.now();
        return { playing: mode, paused: false, pendingMs: 0, hint: null, newBest: false };
    }

    /** 回傳 [操作前, 操作後]；沒有變化（題目格、暫停中）回 null */
    private edit(fn: (game: Game) => Game): [Game, Game] | null {
        const before = this.current();
        if (this.snap.paused || !before) return null;
        this.updateGame(fn, { hint: null });
        const after = this.current();
        return after && after !== before ? [before, after] : null;
    }

    private editCell(cell: number, fn: (game: Game) => Game) {
        const change = this.edit(fn);
        if (!change) return;
        const kind = soundOf(...change, cell);
        sound.sudoku(kind, change[1].values[cell] || undefined);
        // 手機靜音時也感覺得到（iOS 不支援）；跟著站內的靜音開關
        if (kind === 'conflict' && !sound.isMuted()) navigator.vibrate?.(40);
    }

    actions = {
        startFree: (difficulty: Difficulty) =>
            this.begin(newGame('free', null, difficulty, freePuzzle(difficulty, randomSeed()))),
        startDaily: () => {
            const { today } = this.snap;
            const { difficulty, puzzle } = dailyPuzzle(today);
            this.begin(newGame('daily', today, difficulty, puzzle));
        },
        resume: (mode: Mode) => {
            if (this.snap.save?.games[mode]) this.set(this.entering(mode));
        },
        toMenu: () => {
            this.flush();
            this.set({ playing: null, paused: false, pendingMs: 0, hint: null });
        },
        setPaused: (paused: boolean) => {
            this.flush();
            this.set({ paused });
        },
        place: (cell: number, digit: number) => this.editCell(cell, g => placeDigit(g, cell, digit)),
        note: (cell: number, digit: number) => this.editCell(cell, g => toggleNote(g, cell, digit)),
        erase: (cell: number) => this.editCell(cell, g => erase(g, cell)),
        fillNotes: () => { if (this.edit(fillNotes)) sound.sudoku('note'); },
        undo: () => { if (this.edit(undo)) sound.sudoku('undo'); },
        restart: () => { if (this.edit(restart)) sound.sudoku('erase'); },
        /** 同一個提示還在畫面上時再按不重複計次。回傳提示的格子 */
        hint: (): number | null => {
            if (this.snap.paused) return null;
            if (this.snap.hint) return this.snap.hint.cell;
            const game = this.current();
            const hint = game && findHint(game);
            if (!hint) return null;
            this.updateGame(g => ({ ...g, hints: g.hints + 1 }), { hint });
            sound.sudoku('hint');
            return hint.cell;
        },
        applyHint: () => {
            const { hint } = this.snap;
            if (hint?.kind === 'place') this.editCell(hint.cell, g => placeDigit(g, hint.cell, hint.digit));
            else if (hint) this.editCell(hint.cell, g => erase(g, hint.cell));
        },
        dismissHint: () => this.set({ hint: null }),
        /** 存檔讀不了時重新開始（原始內容先備份） */
        reset: () => {
            discardBrokenSave();
            this.commit(newSave(), { status: 'ready' });
        },
    };
}

export type SudokuActions = SudokuStore['actions'];

export function useSudoku() {
    const [store] = useState(() => new SudokuStore());
    const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot);

    useEffect(() => {
        store.start();
        return () => store.stop();
    }, [store]);

    return { ...snap, actions: store.actions };
}
