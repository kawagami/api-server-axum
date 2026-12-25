// 題目的文字格式。題庫用壓縮格式：數字照寫，連續空格寫成一個字母（a = 1 格、b = 2 格 … z = 26 格）。

import { CELLS } from './grid';

export function encodePuzzle(puzzle: readonly number[]): string {
    let out = '';
    let blanks = 0;
    const flush = () => {
        for (; blanks > 0; blanks -= Math.min(blanks, 26)) out += String.fromCharCode(96 + Math.min(blanks, 26));
    };
    for (const v of puzzle) {
        if (v === 0) blanks++;
        else {
            flush();
            out += v;
        }
    }
    flush();
    return out;
}

export function decodePuzzle(text: string): number[] {
    const out: number[] = [];
    for (const ch of text) {
        if (ch >= '1' && ch <= '9') out.push(Number(ch));
        else out.push(...new Array<number>(ch.charCodeAt(0) - 96).fill(0));
    }
    if (out.length !== CELLS) throw new Error(`題目長度不對：${text}`);
    return out;
}

/** 存檔用的 81 字元字串（0 = 空格） */
export const toDigits = (values: readonly number[]) => values.join('');

export function fromDigits(text: unknown): number[] | null {
    return typeof text === 'string' && /^[0-9]{81}$/.test(text) ? [...text].map(Number) : null;
}
