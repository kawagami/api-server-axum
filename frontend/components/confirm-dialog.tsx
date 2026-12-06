"use client";

import Modal from "@/components/modal";
import PendingButton from "@/components/pending-button";

/**
 * 確認框，取代 `window.confirm`。後台破壞性操作全用它；前台只用在「沒有按鈕可以按兩次」的情境
 * （例如 FGO 規劃器開分享連結時問要不要取代目前設定），一般前台操作照慣例用「按兩次」。
 * 預設值是後台的（中文「取消」、後台底色、紅色確認鈕）；前台要傳 `cancelLabel`（翻譯）、`surface="public"`，
 * 不是刪除類的操作用 `tone="primary"`。
 *
 * 為什麼不用 `window.confirm`：訊息只能是純字串（塞不進「哪一筆」的視覺強調）、
 * 樣式不受控、部分瀏覽器設定可停用原生對話框 —— 停用時 `confirm()` 直接回 `false`，
 * 使用者按刪除完全沒反應，而且沒有任何徵兆。
 *
 * 呼叫端自行條件渲染（`{target && <ConfirmDialog … />}`），本元件永遠是開啟狀態。
 * Esc / 點背景關閉、焦點鎖在框內、關閉還原焦點都由 `components/modal.tsx` 提供。
 */
export default function ConfirmDialog({
    title,
    children,
    confirmLabel = "確定",
    busyLabel,
    busy = false,
    cancelLabel = "取消",
    surface = "admin",
    tone = "danger",
    onConfirm,
    onClose,
}: {
    title: string;
    children?: React.ReactNode;
    confirmLabel?: string;
    busyLabel?: string;
    busy?: boolean;
    cancelLabel?: string;
    surface?: "admin" | "public";
    /** danger＝紅色（刪除等不可逆操作）；primary＝主色（取代、套用這類） */
    tone?: "danger" | "primary";
    onConfirm: () => void;
    onClose: () => void;
}) {
    return (
        // 進行中不讓 Esc / 點背景關掉（避免以為取消了但請求已送出）
        <Modal label={title} onClose={onClose} dismissible={!busy} surface={surface} className="p-6">
            <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100 mb-2">{title}</h2>
            <div className="text-sm text-neutral-600 dark:text-neutral-300 mb-6 wrap-break-word">
                {children}
            </div>
            <div className="flex gap-2">
                <button
                    onClick={onClose}
                    disabled={busy}
                    className="flex-1 px-4 py-2 rounded-lg bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-300 dark:hover:bg-neutral-600 disabled:opacity-50 transition-colors"
                >
                    {cancelLabel}
                </button>
                <PendingButton
                    onClick={onConfirm}
                    pending={busy}
                    pendingLabel={busyLabel ?? `${confirmLabel}中…`}
                    className={`flex-1 flex items-center justify-center gap-1 px-4 py-2 rounded-lg text-white transition-colors ${tone === "danger" ? "bg-red-600 hover:bg-red-700" : "bg-primary-700 hover:bg-primary-800"}`}
                >
                    {confirmLabel}
                </PendingButton>
            </div>
        </Modal>
    );
}
