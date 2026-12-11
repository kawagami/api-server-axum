"use client";

import { useEffect, useRef } from "react";
import { setLeaveGuard } from "@/libs/leave-guard";

/**
 * `active` 為真時，攔下站內導頁並交給 `onBlocked(href)`（通常是開確認框，確認後由呼叫端 `router.push`）。
 *
 * 連結點擊在 window 的 capture 階段處理，比 React 的事件委派早；**只 `preventDefault`、不 `stopPropagation`**：
 * Next `<Link>` 自己的 onClick 照跑（行動版側欄點了會收起、快速跳頁點了會關閉），
 * 它看到 `defaultPrevented` 就不導頁（next/dist/client/app-dir/link.js）。
 *
 * 不攔：外站連結與另開分頁（交給 `beforeunload`）、修飾鍵點擊（開新分頁）、同頁錨點、download 連結。
 * 瀏覽器「上一頁」不攔（popstate 無法取消）—— 既有文章下次打開仍會從本機草稿復原。
 */
export function useLeaveGuard(active: boolean, onBlocked: (href: string) => void) {
    const onBlockedRef = useRef(onBlocked);
    useEffect(() => {
        onBlockedRef.current = onBlocked;
    });

    useEffect(() => {
        if (!active) return;

        const block = (href: string): boolean => {
            const url = new URL(href, window.location.href);
            if (url.origin !== window.location.origin) return false;
            if (url.pathname === window.location.pathname && url.search === window.location.search) return false;
            onBlockedRef.current(url.pathname + url.search + url.hash);
            return true;
        };

        const onClick = (e: MouseEvent) => {
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            const anchor = e.target instanceof Element ? e.target.closest("a[href]") : null;
            if (!(anchor instanceof HTMLAnchorElement)) return;
            if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
            if (block(anchor.href)) e.preventDefault();
        };

        window.addEventListener("click", onClick, true);
        const release = setLeaveGuard(block);
        return () => {
            window.removeEventListener("click", onClick, true);
            release();
        };
    }, [active]);
}
