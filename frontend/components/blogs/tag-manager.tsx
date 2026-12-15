"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Trash2, Tags } from "lucide-react";
import Toast, { useToast } from "@/components/toast";
import ConfirmDialog from "@/components/confirm-dialog";
import TagEditModal from "@/components/blogs/tag-edit-modal";
import { updateBlogTag, mergeBlogTag, deleteBlogTag } from "@/api/blogs.actions";
import { callAction, type ActionResult } from "@/libs/api-error";
import type { BlogTag } from "@/types";

/** 後台用的標籤：各語系名稱 + 中文顯示名 + 篇數（沒有文章在用是 0） */
export type AdminTag = BlogTag & { name: string; count: number };

// 後台標籤管理：改名稱（含翻譯）與代號、合併、刪除。標籤是全站共用的，後端只讓 super_admin 改，
// 所以呼叫端也只在 super_admin 時才渲染。
//
// 位置刻意在清單**上方**且預設收合：排在文章清單之後的話，一頁 50 篇
// 要捲過整份清單才看得到，等於實質不可達。
export default function TagManager({ tags, onChanged }: { tags: AdminTag[]; onChanged?: () => void }) {
    const router = useRouter();
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<AdminTag | null>(null);
    const [deleting, setDeleting] = useState<AdminTag | null>(null);
    const [, startTransition] = useTransition();
    // 成功/失敗都是一次性提示（成功訊息 ErrorBanner 做不到），統一走 useToast，不用 window.alert
    const { toast, showToast } = useToast();

    async function run<T>(fn: () => Promise<ActionResult<T>>, done: (data: T) => string) {
        setBusy(true);
        const res = await callAction(fn);
        setBusy(false);
        if (!res.ok) {
            showToast("error", res.message ?? "操作失敗，請稍後再試");
            return;
        }
        // router.refresh 重抓 server 端的標籤與篇數；onChanged 讓列表那側也跟著更新（代號可能變了）
        startTransition(() => router.refresh());
        onChanged?.();
        setEditing(null);
        setDeleting(null);
        showToast("success", done(res.data));
    }

    if (tags.length === 0) return null;

    const untranslated = tags.filter((t) => !t.labels.en || !t.labels.ja).length;

    // modal 與 Toast 放在 <details> **外面**：details 關閉時會隱藏所有非 summary 的子元素，
    // 擺在裡面的話收合狀態下的提示會整個看不見
    return (
        <>
        <details className="bg-white dark:bg-neutral-900 shadow-lg rounded-lg">
            <summary className="flex items-center gap-2 cursor-pointer select-none p-4 text-sm font-medium text-neutral-800 dark:text-neutral-100">
                <Tags size={16} />
                管理標籤
                <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">
                    {tags.length} 個 — 可改名、翻譯、合併或刪除
                </span>
            </summary>
            <div className="px-4 pb-4 sm:px-6 sm:pb-6">
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-4">
                    標籤全站共用，修改會影響所有文章。
                    {untranslated > 0 && ` 有「*」的 ${untranslated} 個缺英文或日文名稱，那些語系會顯示中文名稱。`}
                </p>
                <ul className="flex flex-wrap gap-2">
                    {tags.map((tag) => (
                        <li
                            key={tag.slug}
                            className="flex items-center gap-1.5 bg-primary-50 dark:bg-primary-900/40 border border-primary-200 dark:border-primary-800 rounded-lg pl-3 pr-1.5 py-1"
                        >
                            <span className="text-sm text-neutral-700 dark:text-neutral-200" title={tag.slug}>
                                {tag.name}{(!tag.labels.en || !tag.labels.ja) && "*"}
                            </span>
                            <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">{tag.count}</span>
                            <button
                                onClick={() => setEditing(tag)}
                                aria-label={`編輯 ${tag.name}`}
                                className="ml-1 p-1.5 rounded-sm text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors"
                            >
                                <Pencil size={14} />
                            </button>
                            <button
                                onClick={() => setDeleting(tag)}
                                aria-label={`刪除 ${tag.name}`}
                                className="p-1.5 rounded-sm text-neutral-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                            >
                                <Trash2 size={14} />
                            </button>
                        </li>
                    ))}
                </ul>
            </div>
        </details>

            {editing && (
                <TagEditModal
                    tag={editing}
                    tags={tags}
                    busy={busy}
                    onClose={() => setEditing(null)}
                    onSave={(next) =>
                        run(() => updateBlogTag(editing.slug, next), () => `已更新標籤「${next.labels["zh-TW"]?.trim()}」`)
                    }
                    onMerge={(into) =>
                        run(() => mergeBlogTag(editing.slug, into.slug), (n) => `已將 ${n} 篇文章的「${editing.name}」併進「${into.name}」`)
                    }
                />
            )}

            {deleting && (
                <ConfirmDialog
                    title="刪除這個標籤？"
                    confirmLabel="刪除"
                    busyLabel="刪除中…"
                    busy={busy}
                    onClose={() => setDeleting(null)}
                    onConfirm={() =>
                        run(() => deleteBlogTag(deleting.slug), (n) => `已刪除「${deleting.name}」，原本用在 ${n} 篇文章`)
                    }
                >
                    將刪除「<span className="font-medium text-neutral-900 dark:text-neutral-100">{deleting.name}</span>」與它的翻譯，
                    並從 {deleting.count} 篇文章移除。文章本身不會被刪除，但此操作無法復原。
                </ConfirmDialog>
            )}

            <Toast toast={toast} />
        </>
    );
}
