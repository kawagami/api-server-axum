"use client";

import Image from "next/image";
import Modal from "@/components/modal";
import ErrorBanner from "@/components/admin/error-banner";
import type { ManagedImage } from "@/hooks/useImageManager";
import PendingButton from "@/components/pending-button";

interface Props {
    image: ManagedImage;
    deleting: boolean;
    /** 上一次按刪除的失敗原因 */
    error: string | null;
    onConfirm: () => void;
    onClose: () => void;
}

export default function DeleteConfirmModal({ image, deleting, error, onConfirm, onClose }: Props) {
    return (
        // 刪除進行中不讓 Esc / 點背景關掉（避免以為取消了但請求已送出）
        <Modal label="刪除圖片" onClose={onClose} dismissible={!deleting} className="p-6">
            <h2 className="text-lg font-semibold mb-4">確定刪除此圖片？</h2>
            <div className="flex justify-center mb-4">
                <Image
                    width={160}
                    height={160}
                    src={image.url}
                    alt="欲刪除的圖片"
                    className="rounded-lg object-cover max-h-40 w-auto ring-1 ring-neutral-200 dark:ring-neutral-700"
                />
            </div>
            {/* 使用中的圖片要講白：刪了文章裡就會破圖（不能不論狀態都同一句泛泛的提醒） */}
            {image.status === 'active' ? (
                <p className="text-sm text-amber-700 dark:text-amber-400 mb-6 text-center">
                    這張圖片<strong className="font-semibold">正被文章使用</strong>，刪除後該文章會顯示破圖。此操作無法復原。
                </p>
            ) : (
                <p className="text-sm text-neutral-500 dark:text-neutral-400 mb-6 text-center">
                    此操作無法復原。
                </p>
            )}
            {error && <div className="mb-4"><ErrorBanner message={error} /></div>}
            <div className="flex gap-2">
                <button
                    onClick={onClose}
                    disabled={deleting}
                    className="flex-1 px-4 py-2 rounded-lg bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-300 dark:hover:bg-neutral-600 disabled:opacity-50 transition-colors"
                >
                    取消
                </button>
                <PendingButton
                    onClick={onConfirm}
                    pending={deleting}
                    pendingLabel="刪除中…"
                    className="flex-1 flex items-center justify-center gap-1 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors"
                >
                    刪除
                </PendingButton>
            </div>
        </Modal>
    );
}
