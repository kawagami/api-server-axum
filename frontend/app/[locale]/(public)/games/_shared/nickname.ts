// 阿瓦隆 / 農場大廳的暱稱：記在 localStorage，回大廳或下次再來不必重打。
// 兩個遊戲共用同一個值（同一個人在哪個房都叫同一個名字）。
// 讀取放在 useState 的 lazy initializer：大廳一開始都是「連線中」畫面，
// 輸入框要等收到 room_list 才渲染，所以初始值不會跟預先產生的 HTML 對不上。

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
