"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import ErrorBanner, { DELETE_FAILED } from "@/components/admin/error-banner";
import ConfirmDialog from "@/components/confirm-dialog";
import { deleteUser } from "./actions";
import { callAction } from "@/libs/api-error";

interface Props {
    user: { id: number; name: string };
    // 目前登入者本人那列 → 停用，避免誤刪自己導致無人可管
    isSelf?: boolean;
}

export default function DeleteUserButton({ user, isSelf }: Props) {
    const router = useRouter();
    const [deleteSent, setDeleteSent] = useState(false);
    const [refreshing, startRefresh] = useTransition();
    const isDeleting = deleteSent || refreshing;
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
        setDeleteSent(true);
        setError(null);
        const res = await callAction(() => deleteUser(user.id));
        setDeleteSent(false);
        if (res.ok) {
            // 確認框跟著重抓的清單一起收：先關的話，那一列還留在表上，看起來像沒刪掉
            startRefresh(() => {
                router.refresh();
                setConfirming(false);
            });
        } else {
            setConfirming(false);
            setError(res.message ?? DELETE_FAILED);
        }
    };

    return (
        <div className="flex flex-col gap-2">
            <button
                onClick={() => setConfirming(true)}
                disabled={isDeleting}
                aria-label={`刪除管理員 ${user.name}`}
                // 與其他清單（留言、訪客留言、文章…）的列內刪除鈕同款：紅字、hover 淡紅底；實心紅底只留給確認框
                className="inline-flex w-fit items-center gap-1 whitespace-nowrap px-2 py-1 text-xs rounded-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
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
