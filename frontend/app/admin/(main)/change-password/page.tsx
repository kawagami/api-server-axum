"use client";

import { startTransition, useActionState, useEffect, useRef } from "react";
import { postChangePassword } from "@/api/auth.actions";
import { callAction } from "@/libs/api-error";
import PageHeader from "@/components/admin/page-header";
import PendingButton from "@/components/pending-button";
import { cn } from "@/libs/cn";
import { ADMIN_INPUT } from "@/libs/input-styles";

type ChangeState = { error: string | null; success: boolean };

export default function ChangePasswordPage() {
    const formRef = useRef<HTMLFormElement>(null);

    const [state, formAction, pending] = useActionState<ChangeState, FormData>(
        async (_prev, formData) => {
            const currentPassword = String(formData.get("currentPassword") ?? "");
            const newPassword = String(formData.get("newPassword") ?? "");
            const confirmPassword = String(formData.get("confirmPassword") ?? "");

            if (newPassword !== confirmPassword) {
                return { error: "新密碼與確認密碼不一致", success: false };
            }

            const result = await callAction(() => postChangePassword({ current_password: currentPassword, new_password: newPassword }));
            if (result.ok) return { error: null, success: true };
            return {
                error: result.status === 422 ? "目前密碼錯誤" : "變更失敗，請稍後再試",
                success: false,
            };
        },
        { error: null, success: false }
    );

    // 成功後清空表單（uncontrolled inputs，靠 form.reset()）並導回登入頁。
    //
    // 後端改密碼成功會撤銷這個帳號的 session（清 Redis user:login:{id}），所以現在這張
    // token 已經失效了。不主動導頁的話，使用者會看到「成功」然後在下一個動作才被彈回
    // 登入頁，看起來像壞掉。延遲一下讓成功訊息看得到。
    useEffect(() => {
        if (!state.success) return;
        formRef.current?.reset();
        const timer = setTimeout(() => {
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- session 已失效，刻意整頁重載清掉 client 端狀態
            window.location.href = "/admin/login?redirect=/admin";
        }, 1500);
        return () => clearTimeout(timer);
    }, [state.success]);

    // 焦點樣式由 globals.css 的全站 :focus-visible 規則統一提供，元件不再各自寫 focus 類別
    const inputClass = cn(ADMIN_INPUT, "w-full");

    return (
        <div className="w-full max-w-2xl flex flex-col gap-4">
            <PageHeader title="修改密碼" />
            {/* onSubmit 手動呼叫 formAction，而不是 <form action>：action 送完 React 會自動清空欄位，
                打錯目前密碼就得三格全部重打（2026-12-05 巡檢）。成功時由上面的 effect 自己 reset */}
            <form
                ref={formRef}
                onSubmit={(e) => {
                    e.preventDefault();
                    const data = new FormData(e.currentTarget);
                    startTransition(() => formAction(data));
                }}
                className="space-y-4"
            >
                <div>
                    <label htmlFor="cp-currentPassword" className="block text-sm text-neutral-600 dark:text-neutral-400 mb-1">目前密碼</label>
                    <input
                        type="password"
                        id="cp-currentPassword"
                        name="currentPassword"
                        required
                        autoComplete="current-password"
                        className={inputClass}
                    />
                </div>
                <div>
                    <label htmlFor="cp-newPassword" className="block text-sm text-neutral-600 dark:text-neutral-400 mb-1">新密碼</label>
                    <input
                        type="password"
                        id="cp-newPassword"
                        name="newPassword"
                        required
                        autoComplete="new-password"
                        className={inputClass}
                    />
                </div>
                <div>
                    <label htmlFor="cp-confirmPassword" className="block text-sm text-neutral-600 dark:text-neutral-400 mb-1">確認新密碼</label>
                    <input
                        type="password"
                        id="cp-confirmPassword"
                        name="confirmPassword"
                        required
                        autoComplete="new-password"
                        className={inputClass}
                    />
                </div>

                {state.success && (
                    <p role="status" className="text-sm text-green-700 dark:text-green-400">
                        密碼已成功變更，即將導向登入頁，請以新密碼重新登入
                    </p>
                )}
                {state.error && (
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{state.error}</p>
                )}

                <PendingButton
                    type="submit"
                    pending={pending}
                    pendingLabel="處理中…"
                    className="w-full flex items-center justify-center gap-2 py-2 px-4 bg-primary-700 hover:bg-primary-800 text-white rounded-lg text-sm font-medium transition-colors"
                >
                    變更密碼
                </PendingButton>
            </form>
        </div>
    );
}
