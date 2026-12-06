"use client";

import { useEffect, useRef } from "react";

const FOCUSABLE = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(",");

/**
 * modal / drawer 的共用行為：Esc 關閉、開啟時鎖住背景捲動、焦點移進容器並困在裡面、
 * 關閉後把焦點還給原本的元素。
 *
 * 開啟時的焦點：容器裡有 `data-autofocus` 的元素就聚焦它，沒有才聚焦第一個可聚焦元素。
 * **不要在對話框內容用 React 的 `autoFocus`**：它在掛載時就先把焦點移進來，這裡記下的「關閉後要還的元素」
 * 會變成那個欄位（關閉後跟著卸載、焦點就丟了），而且會被下面聚焦第一個元素的動作蓋掉（2026-12-03 飲食紀錄表單實測）。
 *
 * `onClose` 不必包 `useCallback`：這裡存在 ref 裡，effect 只跟著 `open` 跑。以前 `onClose` 在依賴陣列裡，
 * 呼叫端傳 inline 函式時，父層任何一次重繪（例如 toast 幾秒後自動消失）都會讓 effect 先 cleanup（焦點還給開啟鈕）
 * 再重跑（焦點移到 data-autofocus／第一個欄位）—— 使用者正在別的欄位打字，焦點就被拉回第一格（2026-12-06 飲食紀錄：
 * 一鍵帶入後馬上編輯那筆，點店家／品項／金額都會跳回日期）。
 *
 * 用法：把回傳的 ref 掛在對話框容器上，並自行補 role="dialog" aria-modal="true"。
 * 容器常駐 DOM（靠 transform 滑出）的 drawer 記得在關閉時加 `inert`，
 * 否則鍵盤仍可 Tab 進看不見的內容。
 */
export default function useDialog<T extends HTMLElement>(open: boolean, onClose: () => void) {
    const ref = useRef<T>(null);
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    });

    useEffect(() => {
        if (!open) return;
        const node = ref.current;
        const restoreTo = document.activeElement as HTMLElement | null;

        const focusables = () =>
            node
                ? Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
                      el => el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement,
                  )
                : [];

        (node?.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0])?.focus();

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                onCloseRef.current();
                return;
            }
            if (e.key !== "Tab") return;
            const items = focusables();
            if (items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement;
            if (e.shiftKey && (active === first || !node?.contains(active))) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && active === last) {
                e.preventDefault();
                first.focus();
            }
        };

        document.addEventListener("keydown", onKeyDown);
        const prevOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        return () => {
            document.removeEventListener("keydown", onKeyDown);
            document.body.style.overflow = prevOverflow;
            // 關閉後把焦點還回去；元素已被卸載（例如導航離開）時就放著讓瀏覽器處理
            if (restoreTo?.isConnected) restoreTo.focus();
        };
    }, [open]);

    return ref;
}
