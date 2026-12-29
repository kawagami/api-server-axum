import { useState, useTransition } from "react";
import { roleLabel } from "@/libs/role-labels";
import { UserPlus } from "lucide-react";
import { createUser } from "./actions";
import { callAction } from "@/libs/api-error";
import PageHeader from "@/components/admin/page-header";
import PendingButton from "@/components/pending-button";
import { cn } from "@/libs/cn";
import { ADMIN_INPUT } from "@/libs/input-styles";
import type { Role } from "@/types";

interface Props {
    /** 頁首說明；按鈕在頁首右側、表單在頁首下方，所以頁首由這裡一起畫 */
    description: string;
    /** 空陣列 = 沒有 role:assign：不顯示角色區，送空陣列由後端套用 `new_user_default_roles` */
    allRoles: Role[];
    defaultRoleIds: number[];
}

export default function CreateUserForm({ description, allRoles, defaultRoleIds }: Props) {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [roleIds, setRoleIds] = useState<number[]>(defaultRoleIds);
    const [error, setError] = useState("");
    const [isPending, startTransition] = useTransition();

    function reset() {
        setName("");
        setEmail("");
        setPassword("");
        setRoleIds(defaultRoleIds);
        setError("");
    }

    function toggleRole(id: number) {
        setRoleIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    }

    // 包成 <form>：填完按 Enter 才會送出
    function submit(e: React.FormEvent) {
        e.preventDefault();
        if (isPending || !name.trim() || !password) return;
        setError("");
        startTransition(async () => {
            const res = await callAction(() => createUser({ name: name.trim(), email, password, role_ids: roleIds }));
            if (res.ok) {
                reset();
                setOpen(false);
            } else {
                setError(res.status === 409 ? "這個名稱已經有人用了，換一個再試" : (res.message ?? "建立失敗，請稍後再試"));
            }
        });
    }

    if (!open) {
        const openButton = (
            <button
                onClick={() => setOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium bg-primary-700 hover:bg-primary-800 text-white rounded-lg transition-colors"
            >
                <UserPlus size={16} />
                新增管理員
            </button>
        );
        return <PageHeader title="管理員" description={description} actions={openButton} />;
    }

    return (
        <>
            <PageHeader title="管理員" description={description} />
            <form onSubmit={submit} className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded-lg p-4 space-y-3">
                <h2 className="text-sm font-semibold text-neutral-800 dark:text-neutral-200">新增管理員</h2>

                <div className="grid gap-3 sm:grid-cols-3">
                    <input
                        type="text"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        placeholder="名稱（登入帳號）"
                        aria-label="名稱（登入帳號）"
                        autoComplete="off"
                        spellCheck={false}
                        autoFocus
                        maxLength={255}
                        className={cn(ADMIN_INPUT, "text-sm")}
                    />
                    <input
                        type="email"
                        value={email}
                        onChange={e => setEmail(e.target.value)}
                        placeholder="Email（選填）"
                        aria-label="Email（選填）"
                        className={cn(ADMIN_INPUT, "text-sm")}
                    />
                    <input
                        type="password"
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        placeholder="密碼"
                        aria-label="密碼"
                        autoComplete="new-password"
                        className={cn(ADMIN_INPUT, "text-sm")}
                    />
                </div>

                {allRoles.length > 0 && (
                    <div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-1.5">角色（都不勾＝套用平台設定的預設角色）</p>
                        <div className="flex flex-wrap gap-1">
                            {allRoles.map(role => {
                                const active = roleIds.includes(role.id);
                                return (
                                    <button
                                        key={role.id}
                                        type="button"
                                        onClick={() => toggleRole(role.id)}
                                        aria-pressed={active}
                                        className={`px-2.5 py-1.5 text-xs rounded-full border transition-colors ${
                                            active
                                                ? "bg-primary-100 border-primary-400 text-primary-700 dark:bg-primary-900 dark:border-primary-500 dark:text-primary-300"
                                                : "bg-neutral-100 border-neutral-300 text-neutral-600 dark:bg-neutral-800 dark:border-neutral-600 dark:text-neutral-400"
                                        }`}
                                    >
                                        {roleLabel(role.name)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}

                <div className="flex gap-2">
                    <PendingButton
                        type="submit"
                        pending={isPending}
                        pendingLabel="建立中…"
                        disabled={!isPending && (!name.trim() || !password)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium bg-primary-700 hover:bg-primary-800 disabled:opacity-50 text-white rounded-lg transition-colors"
                    >
                        建立
                    </PendingButton>
                    <button
                        type="button"
                        onClick={() => {
                            reset();
                            setOpen(false);
                        }}
                        disabled={isPending}
                        className="px-4 py-2 text-sm font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 rounded-lg transition-colors"
                    >
                        取消
                    </button>
                </div>
            </form>
        </>
    );
}
