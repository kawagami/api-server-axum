// 座位憑證：斷線、重新整理、關掉再打開都靠它接回原座位（後端 `seat_token` 發、`resume_room` 用）。
// 等同自己的私有角色，只存本機，不可顯示或送給別人。
//
// 存兩份：sessionStorage 認「這個分頁」，進頁自動接回；localStorage 給新開的分頁，
// 只在大廳顯示「回到剛才的房間」讓人自己按 —— 自動接會搶走另一個分頁正在玩的座位。

const KEY = 'games:avalon-seat';

function read(store: 'sessionStorage' | 'localStorage'): string | null {
    if (typeof window === 'undefined') return null;
    try { return window[store].getItem(KEY); } catch { return null; }
}

export const loadTabToken = () => read('sessionStorage');
export const loadSavedToken = () => read('localStorage');

export function saveToken(token: string): void {
    try {
        window.sessionStorage.setItem(KEY, token);
        window.localStorage.setItem(KEY, token);
    } catch { /* 私密模式等，只是不能接回 */ }
}

/** 這個分頁不再持有座位。別的分頁存的是另一個座位時，不動 localStorage */
export function clearToken(token: string | null, { keepSaved = false } = {}): void {
    try {
        window.sessionStorage.removeItem(KEY);
        if (!keepSaved && (token === null || loadSavedToken() === token)) window.localStorage.removeItem(KEY);
    } catch { /* 同上 */ }
}
