"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Trash2, ExternalLink } from "lucide-react";
import { getAllBlogComments, deleteBlogComment } from "@/api/blog-comments";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import ConfirmDialog from "@/components/admin/confirm-dialog";
import ErrorBanner, { LOAD_FAILED, DELETE_FAILED } from "@/components/admin/error-banner";
import PageHeader from "@/components/admin/page-header";
import AdminTableContainer from "@/components/admin/admin-table-container";
import usePagedList from "@/hooks/usePagedList";
import { formatDateTime } from "@/libs/admin-datetime";
import type { AdminBlogComment } from "@/types";
import PendingButton from "@/components/pending-button";

const LIMIT = 50;

/** 文章欄的顯示名：沒有標題（尚未寫 h1）時退回 id 前 8 碼，與文章清單的「未命名文章」同一套 */
function blogLabel(c: AdminBlogComment): string {
    return c.blog_title || `未命名文章 · ${c.blog_id.slice(0, 8)}`;
}

/** 確認框裡引用的留言摘要：太長只取開頭，換行壓成空白 */
function excerpt(text: string): string {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
}

export default function BlogCommentsClient({ canDelete }: { canDelete: boolean }) {
    const { items: comments, hasMore, isPending, failed, load, loadMore, setItems } =
        usePagedList<AdminBlogComment>();
    const [deletingId, setDeletingId] = useState<number | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    // 待確認刪除的那一則（ConfirmDialog 開著時有值）
    const [target, setTarget] = useState<AdminBlogComment | null>(null);

    useEffect(() => {
        load(page => getAllBlogComments(page, LIMIT));
    }, [load]);

    async function handleDelete(id: number) {
        if (deletingId) return;
        setDeleteError(null);
        setDeletingId(id);
        try {
            await deleteBlogComment(id);
            setItems(prev => prev.filter(c => c.id !== id));
            setTarget(null);
        } catch {
            // 失敗也關框：錯誤顯示在頁面上方的 ErrorBanner，框留著會擋住它
            setDeleteError(DELETE_FAILED);
            setTarget(null);
        } finally {
            setDeletingId(null);
        }
    }

    const colSpan = canDelete ? 5 : 4;

    return (
        <div className="w-full flex min-h-0 flex-1 flex-col gap-4">
            <PageHeader title="文章留言" description="訪客與會員在文章下的留言" />

            <ErrorBanner message={failed ? LOAD_FAILED : deleteError} />

            <div className={`flex min-h-0 flex-1 flex-col transition-opacity ${isPending ? 'opacity-60' : ''}`}>
                <AdminTableContainer stickyHead fill>
                    <AdminTable className="text-sm">
                        <thead>
                            <AdminHeadRow>
                                <AdminTh className="whitespace-nowrap">時間</AdminTh>
                                <AdminTh className="whitespace-nowrap">來自</AdminTh>
                                <AdminTh className="min-w-[16rem]">內容</AdminTh>
                                <AdminTh className="whitespace-nowrap">文章</AdminTh>
                                {canDelete && <AdminTh className="whitespace-nowrap"></AdminTh>}
                            </AdminHeadRow>
                        </thead>
                        <tbody>
                            {comments.length === 0 ? (
                                <AdminEmptyRow colSpan={colSpan}>
                                    {isPending ? '載入中…' : '目前沒有留言'}
                                </AdminEmptyRow>
                            ) : (
                                comments.map(c => (
                                    <AdminRow key={c.id}>
                                        <AdminTd className="whitespace-nowrap text-xs text-neutral-500 dark:text-neutral-400">
                                            {formatDateTime(c.created_at)}
                                        </AdminTd>
                                        <AdminTd className="text-xs">
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-neutral-800 dark:text-neutral-200">{c.author_name || '訪客'}</span>
                                                {c.is_member && (
                                                    <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-medium bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300">
                                                        會員
                                                    </span>
                                                )}
                                            </div>
                                        </AdminTd>
                                        <AdminTd className="max-w-md whitespace-pre-wrap wrap-break-word text-neutral-800 dark:text-neutral-200">
                                            {c.content}
                                        </AdminTd>
                                        <AdminTd className="max-w-[14rem] text-xs">
                                            {/* 以前只有「查看」兩字，要點開才知道是哪篇；圖示 inline-block 跟在最後一行後面（標題會折行，不用 inline-flex） */}
                                            <Link
                                                href={`/zh-TW/blogs/${c.blog_id}`}
                                                target="_blank"
                                                title="在新分頁開啟文章"
                                                className="text-primary-700 dark:text-primary-300 hover:underline wrap-break-word"
                                            >
                                                {blogLabel(c)}
                                                <ExternalLink className="ml-1 inline-block h-3 w-3 align-[-2px]" aria-hidden />
                                            </Link>
                                        </AdminTd>
                                        {canDelete && (
                                            <AdminTd className="whitespace-nowrap">
                                                <button
                                                    onClick={() => setTarget(c)}
                                                    disabled={deletingId === c.id}
                                                    className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 transition-colors"
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                    刪除
                                                </button>
                                            </AdminTd>
                                        )}
                                    </AdminRow>
                                ))
                            )}
                        </tbody>
                    </AdminTable>
                </AdminTableContainer>
            </div>

            {hasMore && (
                <div className="flex shrink-0 justify-center">
                    <PendingButton
                        onClick={loadMore}
                        className="inline-flex items-center gap-1.5 px-6 py-2 bg-neutral-800 dark:bg-neutral-200 text-white dark:text-neutral-900 rounded-sm hover:bg-neutral-700 dark:hover:bg-neutral-300 disabled:opacity-50 text-sm font-medium transition-colors"
                        pending={isPending}
                        pendingLabel="載入中…"
                    >
                        載入更多
                    </PendingButton>
                </div>
            )}

            {target && (
                <ConfirmDialog
                    title="刪除這則留言？"
                    confirmLabel="刪除"
                    busyLabel="刪除中…"
                    busy={deletingId === target.id}
                    onClose={() => setTarget(null)}
                    onConfirm={() => handleDelete(target.id)}
                >
                    {target.author_name || "訪客"} 在「<span className="font-medium text-neutral-900 dark:text-neutral-100">{blogLabel(target)}</span>」的留言：
                    <span className="mt-1 block text-neutral-500 dark:text-neutral-400">{excerpt(target.content)}</span>
                    <span className="mt-2 block">此操作無法復原。</span>
                </ConfirmDialog>
            )}
        </div>
    );
}
