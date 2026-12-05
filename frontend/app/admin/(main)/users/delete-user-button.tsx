"use client";

import { useState } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import ErrorBanner, { DELETE_FAILED } from "@/components/admin/error-banner";
import ConfirmDialog from "@/components/admin/confirm-dialog";
import { deleteUser } from "./actions";

interface Props {
    user: { id: number; name: string };
    // 目前登入者本人那列 → 停用，避免誤刪自己導致無人可管
    isSelf?: boolean;
}

export default function DeleteUserButton({ user, isSelf }: Props) {
    const router = useRouter();
    const [isDeleting, setIsDeleting] = useState(false);
    // 原生 confirm() 換成後台確認框（瀏覽器停用對話框時 confirm 直接回 false，按了沒反應）
    const [confirming, setConfirming] = useState(false);
    // 操作失敗一律走 ErrorBanner，不用 window.alert
    const [error, setError] = useState<string | null>(null);

    if (isSelf) {
        return (
            <span
                className="text-xs text-neutral-500 dark:text-neutral-400"
                title="無法刪除目前登入的帳號"
            >
                本人
            </span>
        );
    }

    const handleDelete = async () => {
        if (isDeleting) return;
        setIsDeleting(true);
        setError(null);
        try {
            const res = await deleteUser(user.id);
            setConfirming(false);
            if (res.ok) {
                router.refresh();
            } else {
                setError(res.message ?? DELETE_FAILED);
            }
        } catch (e) {
            // 401 的導頁是 Next 的 redirect error，要重丟；其餘是 Server Action 本身沒送達（網路中斷）
            unstable_rethrow(e);
            setConfirming(false);
            setError(DELETE_FAILED);
        } finally {
            setIsDeleting(false);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <button
                onClick={() => setConfirming(true)}
                disabled={isDeleting}
                aria-label={`刪除管理員 ${user.name}`}
                className={`inline-flex w-fit items-center gap-1 whitespace-nowrap px-3 py-2 text-xs font-medium rounded-lg text-white transition-colors ${
                    isDeleting ? "bg-neutral-400 cursor-not-allowed" : "bg-red-600 hover:bg-red-700"
                }`}
            >
                {isDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                {isDeleting ? "刪除中…" : "刪除"}
            </button>
            <ErrorBanner message={error} />
            {confirming && (
                <ConfirmDialog
                    title="刪除管理員"
                    confirmLabel="刪除"
                    busy={isDeleting}
                    onConfirm={handleDelete}
                    onClose={() => setConfirming(false)}
                >
                    確定刪除管理員「<strong className="text-neutral-900 dark:text-neutral-100">{user.name}</strong>」？
                    這個帳號會立刻無法登入，名下的文章、圖片與 Torrent 也會一併刪除。此操作無法復原。
                </ConfirmDialog>
            )}
        </div>
    );
}
