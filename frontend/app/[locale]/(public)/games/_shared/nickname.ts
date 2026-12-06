// 阿瓦隆 / 農場大廳的暱稱：記在 localStorage，回大廳或下次再來不必重打。
// 兩個遊戲共用同一個值（同一個人在哪個房都叫同一個名字）。
// 讀取放在 useState 的 lazy initializer：大廳在 SSR 與 hydration 時都是「連線中」畫面，
// 輸入框要等收到 room_list 才渲染，所以初始值與伺服器不同不會造成 hydration mismatch。

const KEY = 'games:nickname';

export function loadNickname(): string {
    if (typeof window === 'undefined') return '';
    try { return window.localStorage.getItem(KEY) ?? ''; } catch { return ''; }
}

export function saveNickname(nickname: string): void {
    try {
        if (nickname) window.localStorage.setItem(KEY, nickname);
        else window.localStorage.removeItem(KEY);
    } catch { /* 私密模式等，只是不記住 */ }
}
