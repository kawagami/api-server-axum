"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, Loader2, Trash2 } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import {
    beginPasskeyRegistration,
    deletePasskey,
    finishPasskeyRegistration,
    getPasskeys,
} from "@/api/auth";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd } from "@/components/admin/table";
import PageHeader from "@/components/admin/page-header";
import ErrorBanner from "@/components/admin/error-banner";
import { callAction } from "@/libs/api-error";
import ConfirmDialog from "@/components/confirm-dialog";
import { cn } from "@/libs/cn";
import { ADMIN_INPUT } from "@/libs/input-styles";
import { formatDateTime } from "@/libs/admin-datetime";
import type { PasskeyItem } from "@/types";

export default function PasskeysPage() {
    const [passkeys, setPasskeys] = useState<PasskeyItem[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [deletingId, setDeletingId] = useState<number | null>(null);
    // 待確認刪除的那一把（原生 confirm() 換成後台確認框）
    const [deleteTarget, setDeleteTarget] = useState<PasskeyItem | null>(null);
    const labelRef = useRef<HTMLInputElement>(null);

    const reload = useCallback(async () => {
        try {
            setPasskeys(await getPasskeys());
        } catch {
            setError("載入失敗，請重新整理");
        }
    }, []);

    useEffect(() => {
        // setState 發生在 fetch await 之後，非同步、不會 cascading render
        // eslint-disable-next-line react-hooks/set-state-in-effect
        reload();
    }, [reload]);

    const handleCreate = async () => {
        setError(null);
        setCreating(true);
        try {
            const begin = await callAction(beginPasskeyRegistration);
            if (!begin.ok) {
                setError(begin.message ?? "建立失敗，請稍後再試");
                return;
            }
            const credential = await startRegistration({ optionsJSON: begin.data.publicKey });
            const label = labelRef.current?.value.trim() || "我的裝置";
            const result = await finishPasskeyRegistration(credential, label);
            if (!result.ok) {
                setError(
                    result.status === 409
                        ? "此裝置已註冊過 passkey"
                        : "建立失敗，請確認裝置支援 passkey 後再試",
                );
                return;
            }
            if (labelRef.current) labelRef.current.value = "";
            await reload();
        } catch (e) {
            // 走到這裡的是瀏覽器端 ceremony（startRegistration）的錯誤，或 finish 沒送達
            const err = e as Error;
            if (err.name === "NotAllowedError" || err.name === "AbortError") {
                // 使用者取消，不當錯誤
            } else if (err.name === "InvalidStateError") {
                setError("此裝置已註冊過 passkey");
            } else {
                setError("建立失敗，請確認裝置支援 passkey 後再試");
            }
        } finally {
            setCreating(false);
        }
    };

    const handleDelete = async (item: PasskeyItem) => {
        setError(null);
        setDeletingId(item.id);
        const res = await callAction(() => deletePasskey(item.id));
        if (res.ok) {
            await reload();
        } else {
            setError(res.message ?? "刪除失敗，請稍後再試");
        }
        setDeletingId(null);
        setDeleteTarget(null);
    };

    return (
        <div className="w-full flex flex-col gap-4">
            <PageHeader
                title="Passkey 管理"
                description="以指紋、臉部辨識或裝置密碼登入後台，免輸入密碼。密碼登入永遠保留，刪光 passkey 也不會被鎖在門外。"
            />

            <div className="flex flex-col sm:flex-row gap-2">
                <input
                    type="text"
                    ref={labelRef}
                    placeholder="名稱（如：工作筆電）"
                    aria-label="新 Passkey 的名稱"
                    maxLength={64}
                    className={cn(ADMIN_INPUT, "flex-1")}
                />
                <button
                    type="button"
                    onClick={handleCreate}
                    disabled={creating}
                    className="px-4 py-2 bg-primary-700 hover:bg-primary-800 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors"
                >
                    {creating ? (
                        <span className="flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />建立中…</span>
                    ) : (
                        <span className="flex items-center justify-center gap-2"><KeyRound className="w-4 h-4" />新增 Passkey</span>
                    )}
                </button>
            </div>

            <ErrorBanner message={error} />

            {passkeys === null ? (
                <div className="flex items-center gap-2 text-neutral-500 dark:text-neutral-400"><Loader2 className="w-4 h-4 animate-spin" />載入中…</div>
            ) : passkeys.length === 0 ? (
                <p className="text-sm text-neutral-500 dark:text-neutral-400">尚未建立任何 Passkey。</p>
            ) : (
                <div className="overflow-x-auto">
                    <AdminTable>
                        <thead>
                            <AdminHeadRow>
                                <AdminTh>名稱</AdminTh>
                                <AdminTh>建立時間</AdminTh>
                                <AdminTh>最後使用</AdminTh>
                                <AdminTh className="w-16">操作</AdminTh>
                            </AdminHeadRow>
                        </thead>
                        <tbody>
                            {passkeys.map((item) => (
                                <AdminRow key={item.id}>
                                    <AdminTd>{item.label}</AdminTd>
                                    <AdminTd>{formatDateTime(item.created_at)}</AdminTd>
                                    <AdminTd>{formatDateTime(item.last_used_at)}</AdminTd>
                                    <AdminTd>
                                        <button
                                            type="button"
                                            onClick={() => setDeleteTarget(item)}
                                            disabled={deletingId === item.id}
                                            aria-label={`刪除 Passkey ${item.label}`}
                                            title="刪除"
                                            className="rounded-sm p-1.5 text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-900/20 dark:hover:text-red-300 disabled:opacity-50 transition-colors"
                                        >
                                            {deletingId === item.id ? (
                                                <Loader2 className="w-4 h-4 animate-spin" />
                                            ) : (
                                                <Trash2 className="w-4 h-4" />
                                            )}
                                        </button>
                                    </AdminTd>
                                </AdminRow>
                            ))}
                        </tbody>
                    </AdminTable>
                </div>
            )}

            {deleteTarget && (
                <ConfirmDialog
                    title="刪除 Passkey"
                    confirmLabel="刪除"
                    busy={deletingId === deleteTarget.id}
                    onConfirm={() => handleDelete(deleteTarget)}
                    onClose={() => setDeleteTarget(null)}
                >
                    確定刪除「<strong className="text-neutral-900 dark:text-neutral-100">{deleteTarget.label}</strong>」？
                    刪除後這台裝置要改用密碼登入。
                </ConfirmDialog>
            )}
        </div>
    );
}
