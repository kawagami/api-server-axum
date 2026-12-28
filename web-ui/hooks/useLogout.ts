import { useState, useTransition } from "react";
import { callAction } from "@/libs/api-error";

/**
 * 登出按鈕的狀態（後台側欄、前台 header 共用）。
 *
 * - `pending`：從按下撐到登入頁出現。登出成功時整頁離開、action 永遠不返回，
 *   包在 transition 裡才會一直等到換頁；不然慢網路下按了畫面毫無反應。
 * - `failed`：登出請求失敗（斷線或伺服器回錯誤）。session 是 httpOnly cookie，client 刪不掉，所以此時人還在登入狀態，
 *   要明講失敗，不能假裝登出了。
 *
 * @param action 清 cookie 並轉址的函式（libs/logout.ts）
 * @param onLoggedOut action 正常返回成功時才執行；現有的 action 成功時整頁離開、不會返回，所以實際上不會執行
 */
export default function useLogout(action: () => Promise<never>, onLoggedOut?: () => void) {
    const [pending, startTransition] = useTransition();
    const [failed, setFailed] = useState(false);

    const logout = () => {
        if (pending) return;
        setFailed(false);
        startTransition(async () => {
            let loggedOut = true;
            try {
                // 成功時整頁離開，這個 await 不會返回；會返回的只有失敗（斷線或伺服器回錯誤）
                loggedOut = (await callAction(action)).ok;
                if (!loggedOut) setFailed(true);
            } finally {
                if (loggedOut) onLoggedOut?.();
            }
        });
    };

    return { pending, failed, logout };
}
