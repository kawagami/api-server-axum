// localStorage 讀寫。私密模式、容量滿等寫不進去的情況一律不丟例外，由回傳值告訴畫面「無法存檔」。

import { parseSave, serializeSave, type SaveFile } from './engine/save';

const KEY = 'games:colony';
/** 讀不了的存檔先備份到這裡再重新開始，之後要救還有原始內容 */
const BROKEN_KEY = 'games:colony:broken';

export type LoadResult = { kind: 'none' } | { kind: 'ok'; save: SaveFile } | { kind: 'broken' };

export function readSave(): LoadResult {
    let text: string | null;
    try {
        text = window.localStorage.getItem(KEY);
    } catch {
        return { kind: 'none' };
    }
    if (text === null) return { kind: 'none' };
    const save = parseSave(text);
    return save ? { kind: 'ok', save } : { kind: 'broken' };
}

export function writeSave(save: SaveFile): boolean {
    try {
        window.localStorage.setItem(KEY, serializeSave(save));
        return true;
    } catch {
        return false;
    }
}

/** 把讀不了的存檔搬到備份 key 後清掉 */
export function discardBrokenSave(): void {
    try {
        const text = window.localStorage.getItem(KEY);
        if (text !== null) window.localStorage.setItem(BROKEN_KEY, text);
        window.localStorage.removeItem(KEY);
    } catch { /* 寫不進去就算了，重新開始時會直接覆蓋 */ }
}

export function isSaveKey(key: string | null): boolean {
    return key === KEY;
}
