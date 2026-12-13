"use client";

import { useState, useTransition } from 'react';
import { roleLabel } from "@/libs/role-labels";
import { ChevronDown, ChevronRight } from 'lucide-react';
import { setUserRoles } from '@/app/admin/(main)/roles/actions';
import { callAction } from '@/libs/api-error';
import ErrorBanner from '@/components/admin/error-banner';
import type { Role } from '@/types';

interface Props {
    userId: number;
    userName: string;
    initialRoles: Role[];
    allRoles: Role[];
    /** 沒有 role:assign 時只列出角色名稱，不給展開編輯 */
    editable: boolean;
}

export default function UserRolesPanel({ userId, userName, initialRoles, allRoles, editable }: Props) {
    const [expanded, setExpanded] = useState(false);
    const [assignedIds, setAssignedIds] = useState<number[]>(initialRoles.map(r => r.id));
    const [isPending, startTransition] = useTransition();
    const [error, setError] = useState<string | null>(null);
    const assignedNames = allRoles.filter(r => assignedIds.includes(r.id)).map(r => roleLabel(r.name)).join('、');

    function toggle(roleId: number) {
        const prev = assignedIds;
        const next = prev.includes(roleId)
            ? prev.filter(id => id !== roleId)
            : [...prev, roleId];

        // 先亮起來再送；被後端擋下（改自己的角色、指派超出自己權限的角色…）就退回原狀，
        // 不然畫面顯示已指派、實際上什麼都沒改
        setAssignedIds(next);
        setError(null);
        startTransition(async () => {
            const res = await callAction(() => setUserRoles(userId, next));
            if (!res.ok) {
                setAssignedIds(prev);
                setError(res.message ?? '角色變更失敗，請稍後再試');
            }
        });
    }

    if (!editable) {
        return <span className="text-sm text-neutral-700 dark:text-neutral-300">{assignedNames || '無角色'}</span>;
    }

    return (
        <div>
            {/* 收合時直接列出角色名稱：只寫「1 role(s)」的話要一列一列展開才知道誰是什麼角色 */}
            <button
                onClick={() => setExpanded(prev => !prev)}
                aria-expanded={expanded}
                aria-label={`${userName} 的角色：${assignedNames || '無'}（點擊${expanded ? '收合' : '編輯'}）`}
                className="flex items-center gap-1 py-1.5 text-left text-sm text-primary-700 dark:text-primary-400 hover:underline"
            >
                {expanded ? <ChevronDown size={14} className="shrink-0" /> : <ChevronRight size={14} className="shrink-0" />}
                {assignedNames || '無角色'}
            </button>

            {expanded && (
                <div className="flex flex-wrap gap-1 mt-2">
                    {allRoles.map(role => {
                        const active = assignedIds.includes(role.id);
                        return (
                            <button
                                key={role.id}
                                onClick={() => toggle(role.id)}
                                disabled={isPending}
                                aria-pressed={active}
                                className={`px-2.5 py-1.5 text-xs rounded-full border transition-colors ${
                                    active
                                        ? 'bg-primary-100 border-primary-400 text-primary-700 dark:bg-primary-900 dark:border-primary-500 dark:text-primary-300'
                                        : 'bg-neutral-100 border-neutral-300 text-neutral-600 dark:bg-neutral-800 dark:border-neutral-600 dark:text-neutral-400'
                                }`}
                            >
                                {roleLabel(role.name)}
                            </button>
                        );
                    })}
                </div>
            )}
            {error && <div className="mt-2"><ErrorBanner message={error} /></div>}
        </div>
    );
}
