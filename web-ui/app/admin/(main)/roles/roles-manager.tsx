import { useMemo, useState, useTransition } from 'react';
import { Trash2, ChevronDown, ChevronRight, Plus, CheckCheck, X } from 'lucide-react';
import { createRole, deleteRole, setRolePermissions } from '@/app/admin/(main)/roles/actions';
import { callAction } from '@/libs/api-error';
import PageHeader from '@/components/admin/page-header';
import ErrorBanner, { DELETE_FAILED } from '@/components/admin/error-banner';
import ConfirmDialog from '@/components/confirm-dialog';
import PendingButton from '@/components/pending-button';
import { cn } from '@/libs/cn';
import { ADMIN_INPUT } from '@/libs/input-styles';
import { roleLabel } from '@/libs/role-labels';
import type { Permission, RoleWithPermissions } from '@/types';

// 內建角色（`role.built_in`，清單只在後端）不准刪、也不准改權限組：不顯示垃圾桶、權限晶片唯讀，
// 免得點了才吃一句後端錯誤

interface Props {
    initialRoles: RoleWithPermissions[];
    allPermissions: Permission[];
    canCreate: boolean;
    canUpdate: boolean;
    canDelete: boolean;
}

export default function RolesManager({ initialRoles, allPermissions, canCreate, canUpdate, canDelete }: Props) {
    const [roles, setRoles] = useState(initialRoles);
    const [expandedId, setExpandedId] = useState<number | null>(null);
    const [isPending, startTransition] = useTransition();
    const [createError, setCreateError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    // 待確認刪除的角色（ConfirmDialog 開著時有值）；刪除中另記，只讓那一筆轉圈
    const [deleteTarget, setDeleteTarget] = useState<RoleWithPermissions | null>(null);
    const [deleting, setDeleting] = useState(false);

    // 依 resource（XXX:YYY 的 XXX）分組，resource 與 action 皆字母排序
    const permissionGroups = useMemo(() => {
        const map = new Map<string, Permission[]>();
        for (const perm of allPermissions) {
            const list = map.get(perm.resource);
            if (list) list.push(perm);
            else map.set(perm.resource, [perm]);
        }
        return Array.from(map.entries())
            .map(([resource, perms]) => ({
                resource,
                perms: [...perms].sort((a, b) => a.action.localeCompare(b.action)),
            }))
            .sort((a, b) => a.resource.localeCompare(b.resource));
    }, [allPermissions]);

    function toggleExpand(id: number) {
        setExpandedId(prev => (prev === id ? null : id));
    }

    function applyPermissions(role: RoleWithPermissions, next: Permission[]) {
        setError(null);
        startTransition(async () => {
            const res = await callAction(() => setRolePermissions(role.id, next.map(p => p.id)));
            if (!res.ok) {
                // 失敗就不動本地狀態，勾選框維持與後端一致。
                // 常見原因：內建角色不可改（400，訊息帶原因）、或授出了自己沒有的權限（403，只說權限不足）
                setError(res.message ?? '權限更新失敗，請稍後再試');
                return;
            }
            setRoles(prev =>
                prev.map(r => (r.id === role.id ? { ...r, permissions: next } : r))
            );
        });
    }

    // 一次全選 / 全不選某個 resource 底下的所有 permission
    function handleGroupToggle(role: RoleWithPermissions, perms: Permission[], selectAll: boolean) {
        const current = role.permissions;
        const groupIds = new Set(perms.map(p => p.id));
        const next = selectAll
            ? [...current, ...perms.filter(p => !current.some(c => c.id === p.id))]
            : current.filter(p => !groupIds.has(p.id));
        applyPermissions(role, next);
    }

    // onSubmit 而不是 <form action>：action 送完 React 會自動清空欄位，建立失敗時打好的名稱也跟著不見
    async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (creating) return;
        const form = e.currentTarget;
        setCreateError(null);
        setCreating(true);
        const res = await callAction(() => createRole(new FormData(form))).finally(() => setCreating(false));
        if (!res.ok) {
            setCreateError(res.status === 409 ? '這個角色名稱已經存在' : (res.message ?? '建立失敗'));
            return;
        }
        form.reset();
        // 本地清單只在掛載時從 props 初始化，不併進來的話新角色要重新整理才看得到
        setRoles(prev => [...prev, { ...res.data, permissions: [] }]);
    }

    // 刪除角色不可復原，先確認
    async function confirmDelete() {
        if (!deleteTarget) return;
        const id = deleteTarget.id;
        setError(null);
        setDeleting(true);
        const res = await callAction(() => deleteRole(id)).finally(() => setDeleting(false));
        setDeleteTarget(null);
        if (!res.ok) {
            setError(res.message ?? DELETE_FAILED);
            return;
        }
        setRoles(prev => prev.filter(r => r.id !== id));
        if (expandedId === id) setExpandedId(null);
    }

    function handlePermissionToggle(role: RoleWithPermissions, permission: Permission) {
        const current = role.permissions;
        const has = current.some(p => p.id === permission.id);
        const next = has
            ? current.filter(p => p.id !== permission.id)
            : [...current, permission];
        applyPermissions(role, next);
    }

    return (
        <div className="w-full flex flex-col gap-4">
            <PageHeader title="角色" description="角色決定管理員能看到與操作哪些後台功能" />

            {/* Create form */}
            {canCreate && <form onSubmit={handleCreate} className="flex flex-col sm:flex-row gap-2">
                <input
                    name="name"
                    required
                    maxLength={50}
                    aria-label="角色名稱"
                    placeholder="角色名稱"
                    className={cn(ADMIN_INPUT, "flex-1 text-sm")}
                />
                <input
                    name="description"
                    aria-label="說明（選填）"
                    placeholder="說明（選填）"
                    className={cn(ADMIN_INPUT, "flex-1 text-sm")}
                />
                <PendingButton
                    type="submit"
                    pending={creating}
                    pendingLabel="新增中…"
                    className="inline-flex items-center justify-center gap-1 px-4 py-2 text-sm text-white bg-primary-700 rounded-lg hover:bg-primary-800 transition-colors"
                >
                    <Plus size={14} />
                    新增
                </PendingButton>
            </form>}
            {createError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{createError}</p>}
            <ErrorBanner message={error} />

            {/* Role list */}
            <div className="space-y-2">
                {roles.map(role => {
                    const builtIn = role.built_in;
                    const editable = canUpdate && !builtIn;
                    const expanded = expandedId === role.id;
                    return (
                        <div key={role.id} className="rounded-lg border border-neutral-200 bg-white dark:border-neutral-700 dark:bg-neutral-900">
                            <div className="flex items-center justify-between gap-2 px-4 py-3">
                                <button
                                    onClick={() => toggleExpand(role.id)}
                                    aria-expanded={expanded}
                                    className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-left"
                                >
                                    {expanded ? <ChevronDown size={16} className="shrink-0" /> : <ChevronRight size={16} className="shrink-0" />}
                                    <span className="font-medium break-all dark:text-white">{roleLabel(role.name)}</span>
                                    {builtIn && (
                                        <>
                                            <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">{role.name}</span>
                                            <span className="rounded-sm bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">內建</span>
                                        </>
                                    )}
                                    {/* 收合時也看得到權限多寡：只看說明（例如「後台全功能」）會誤判，展開才知道實際幾項 */}
                                    <span className="rounded-sm bg-primary-50 px-1.5 py-0.5 text-xs text-primary-700 dark:bg-primary-900/40 dark:text-primary-300">
                                        {role.name === 'super_admin' ? '全部權限' : `${role.permissions?.length ?? 0} 項權限`}
                                    </span>
                                    {role.description && (
                                        <span className="text-sm text-neutral-500 dark:text-neutral-400">— {role.description}</span>
                                    )}
                                </button>
                                {canDelete && !builtIn && (
                                    <button
                                        onClick={() => setDeleteTarget(role)}
                                        aria-label={`刪除角色 ${role.name}`}
                                        title="刪除角色"
                                        className="shrink-0 rounded-sm p-2 text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-900/20 dark:hover:text-red-300 transition-colors"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                )}
                            </div>

                            {expanded && (
                                <div className="px-4 pb-4 border-t border-neutral-200 dark:border-neutral-700">
                                    {role.name === 'super_admin' ? (
                                        // super_admin 不靠 role_permissions，後端直接給全部權限；列出 0/N 的晶片反而誤導
                                        <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-3">自動擁有全部權限，不需要設定。</p>
                                    ) : (
                                        <>
                                            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-3 mb-3">
                                                {builtIn
                                                    ? '內建角色的權限固定，不能修改；要不同的權限組合請新增角色。'
                                                    : editable
                                                        ? '權限設定（點擊切換；每組可一次全選／全不選）'
                                                        : '你只有檢視權限。'}
                                            </p>
                                            <div className="space-y-4">
                                                {permissionGroups.map(({ resource, perms }) => {
                                                    const activeCount = perms.filter(
                                                        p => role.permissions?.some(rp => rp.id === p.id) ?? false
                                                    ).length;
                                                    const allActive = activeCount === perms.length;
                                                    return (
                                                        <div key={resource}>
                                                            <div className="flex items-center gap-2 mb-2">
                                                                <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                                                                    {resource}
                                                                </span>
                                                                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                                                    {activeCount}/{perms.length}
                                                                </span>
                                                                {editable && (
                                                                    <button
                                                                        onClick={() => handleGroupToggle(role, perms, !allActive)}
                                                                        disabled={isPending}
                                                                        className="flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-sm border border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-800 disabled:opacity-50 transition-colors"
                                                                    >
                                                                        {allActive
                                                                            ? <><X size={12} /> 全不選</>
                                                                            : <><CheckCheck size={12} /> 全選</>}
                                                                    </button>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-wrap gap-2">
                                                                {perms.map(perm => {
                                                                    const active = role.permissions?.some(p => p.id === perm.id) ?? false;
                                                                    const chip = `px-2.5 py-1.5 text-xs rounded-full border transition-colors ${
                                                                        active
                                                                            ? 'bg-primary-100 border-primary-400 text-primary-700 dark:bg-primary-900 dark:border-primary-500 dark:text-primary-300'
                                                                            : 'bg-neutral-100 border-neutral-300 text-neutral-600 dark:bg-neutral-800 dark:border-neutral-600 dark:text-neutral-400'
                                                                    }`;
                                                                    return !editable ? (
                                                                        <span key={perm.id} title={`${perm.resource}:${perm.action}`} className={chip}>
                                                                            {perm.action}
                                                                        </span>
                                                                    ) : (
                                                                        <button
                                                                            key={perm.id}
                                                                            onClick={() => handlePermissionToggle(role, perm)}
                                                                            disabled={isPending}
                                                                            aria-pressed={active}
                                                                            title={`${perm.resource}:${perm.action}`}
                                                                            className={chip}
                                                                        >
                                                                            {perm.action}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}

                {roles.length === 0 && (
                    <p className="text-center text-neutral-500 dark:text-neutral-400 py-8">尚無角色</p>
                )}
            </div>

            {deleteTarget && (
                <ConfirmDialog
                    title="刪除角色"
                    confirmLabel="刪除"
                    busy={deleting}
                    onConfirm={confirmDelete}
                    onClose={() => setDeleteTarget(null)}
                >
                    確定刪除角色「<strong className="text-neutral-900 dark:text-neutral-100">{deleteTarget.name}</strong>」？
                    已指派這個角色的管理員會失去它帶來的權限。此操作無法復原。
                </ConfirmDialog>
            )}
        </div>
    );
}
