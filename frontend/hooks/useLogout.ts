"use client";

import { useState, useTransition } from "react";
import { callAction } from "@/libs/api-error";

/**
 * 登出按鈕的狀態（後台側欄、前台 header 共用）。
 *
 * - `pending`：從按下撐到登入頁出現。登出的 Server Action 成功時一律 redirect，包在 transition 裡
 *   才會連換頁一起等；不然慢網路下按了畫面毫無反應。
 * - `failed`：請求沒送達（斷線）。session 是 httpOnly cookie，client 刪不掉，所以此時人還在登入狀態，
 *   要明講失敗，不能假裝登出了。
 *
 * @param action 清 cookie 並 redirect 的 Server Action
 * @param onLoggedOut 確定登出後、換頁前執行；失敗時不會執行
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
                // 成功 = redirect，由 callAction 重丟給 Next 換頁；會正常回來的只有「沒送達」
                loggedOut = (await callAction(action)).ok;
                if (!loggedOut) setFailed(true);
            } finally {
                if (loggedOut) onLoggedOut?.();
            }
        });
    };

    return { pending, failed, logout };
}
