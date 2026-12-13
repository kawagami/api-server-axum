/// 房間 / 對局的錯誤提示（server 回的 error.reason 或 room_closed 原因，已轉成文字）。
/// 大廳、房間、對局畫面共用：哪一層沒掛，那一層的錯誤（例如開局失敗）就只會變成「按了沒反應」。
export function GameNotice({ children }: { children: React.ReactNode }) {
    return (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-center text-sm text-red-600 dark:border-red-800 dark:bg-red-950 dark:text-red-400">
            {children}
        </p>
    );
}
