// 後台 JWT 與 session cookie 同為 60 分鐘
const REFRESH_MS = 50 * 60 * 1000;
/** 後端重啟、限流、斷線：很快再試，等下一個 50 分鐘就過期了 */
const RETRY_MS = 60 * 1000;

let timer: ReturnType<typeof setTimeout> | null = null;
/** 每次開始／停止加一：停止前送出的請求晚回來時，不能再排下一輪或導頁 */
let run = 0;

// session 是 httpOnly cookie，同源 fetch 自動帶上，client 端不經手 token
async function refresh(mine: number): Promise<void> {
    let next = RETRY_MS;
    try {
        const res = await fetch('/api/auth/refresh', { method: 'POST' });
        await res.text(); // 內容用不到也要讀完，不然瀏覽器會一直當這個請求還沒結束
        if (mine !== run) return;
        if (res.status === 401 || res.status === 403) {
            stopTokenRefresh();
            // session 已失效，刻意整頁重載清掉 client 端狀態
            window.location.href = '/admin/login';
            return;
        }
        if (res.ok) next = REFRESH_MS;
    } catch {
        // 網路暫時異常：照 RETRY_MS 再試
    }
    if (mine === run) timer = setTimeout(() => void refresh(mine), next);
}

/** 馬上續一次再開始計時：頁面不知道手上的 token 已經用了多久（重新整理、開新分頁） */
export function startTokenRefresh(): void {
    stopTokenRefresh();
    void refresh(run);
}

export function stopTokenRefresh(): void {
    run++;
    if (timer !== null) clearTimeout(timer);
    timer = null;
}
