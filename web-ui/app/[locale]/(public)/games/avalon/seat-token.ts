// 座位憑證：斷線、重新整理、關掉再打開都靠它接回原座位（後端 `seat_token` 發、`resume_room` 用）。
// 等同自己的私有角色，只存本機，不可顯示或送給別人。
//
// 存兩份：sessionStorage 認「這個分頁」，進頁自動接回；localStorage 給新開的分頁，
// 只在大廳顯示「回到剛才的房間」讓人自己按（點到自己房間的邀請連結例外）—— 自動接會搶走另一個分頁正在玩的座位。

const KEY = 'games:avalon-seat';
// localStorage 那個座位是哪一間房（邀請碼）：點到自己房間的邀請連結時直接回座，不要多佔一個位子
const INVITE_KEY = 'games:avalon-seat-invite';

function read(store: 'sessionStorage' | 'localStorage', key = KEY): string | null {
    if (typeof window === 'undefined') return null;
    try { return window[store].getItem(key); } catch { return null; }
}

export const loadTabToken = () => read('sessionStorage');
export const loadSavedToken = () => read('localStorage');
export const loadSavedInvite = () => read('localStorage', INVITE_KEY);

/** 收到 room_update 才知道邀請碼；localStorage 已經是別的分頁的座位就不動 */
export function saveInvite(token: string | null, invite: string): void {
    if (token === null || loadSavedToken() !== token) return;
    try { window.localStorage.setItem(INVITE_KEY, invite); } catch { /* 同下 */ }
}

export function saveToken(token: string): void {
    try {
        window.sessionStorage.setItem(KEY, token);
        window.localStorage.setItem(KEY, token);
    } catch { /* 私密模式等，只是不能接回 */ }
}

/**
 * 這個錯誤是不是「座位接不回來」。後端的 error 不帶是回覆哪一則：斷線時按下的投票會在重連後
 * 先送出、先收到 `not_in_game`，當成接回失敗就會把還有效的憑證丟掉。
 */
export function isResumeRejected(reason: string): boolean {
    return ['resume_failed', 'already_committed', 'feature_disabled'].includes(reason);
}

/** 這個分頁不再持有座位。別的分頁存的是另一個座位時，不動 localStorage */
export function clearToken(token: string | null, { keepSaved = false } = {}): void {
    try {
        window.sessionStorage.removeItem(KEY);
        if (!keepSaved && (token === null || loadSavedToken() === token)) {
            window.localStorage.removeItem(KEY);
            window.localStorage.removeItem(INVITE_KEY);
        }
    } catch { /* 同上 */ }
}
