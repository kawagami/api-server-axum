import { useEffect, useState } from "react";
import { Link } from "@/runtime/router";
import { Trash2, ExternalLink } from "lucide-react";
import { getAllBlogComments, deleteBlogComment } from "@/api/blog-comments.actions";
import { callAction } from "@/libs/api-error";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import ConfirmDialog from "@/components/confirm-dialog";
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

/** 留言者名稱＋會員標記（桌機在「來自」欄、手機在內容上方共用） */
function CommentAuthor({ c }: { c: AdminBlogComment }) {
    return (
        <>
            <span className="text-neutral-800 dark:text-neutral-200">{c.author_name || '訪客'}</span>
            {c.is_member && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-sm text-[10px] font-medium bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300">
                    會員
                </span>
            )}
        </>
    );
}

/** 連結直接寫文章標題（只寫「查看」要點開才知道是哪篇）；圖示 inline-block 跟在最後一行後面（標題會折行，不用 inline-flex） */
function CommentBlogLink({ c, className = '' }: { c: AdminBlogComment; className?: string }) {
    return (
        <Link
            href={`/zh-TW/blogs/${c.blog_id}`}
            target="_blank"
            title="在新分頁開啟文章"
            className={`text-primary-700 dark:text-primary-300 hover:underline wrap-break-word ${className}`}
        >
            {blogLabel(c)}
            <ExternalLink className="ml-1 inline-block h-3 w-3 align-[-2px]" aria-hidden />
        </Link>
    );
}

/** 確認框裡引用的留言摘要：太長只取開頭，換行壓成空白 */
function excerpt(text: string): string {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat;
}

export default function BlogCommentsClient({ canDelete }: { canDelete: boolean }) {
    const { items: comments, total, hasMore, isPending, failed, load, loadMore, removeItems } =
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
        const res = await callAction(() => deleteBlogComment(id));
        setDeletingId(null);
        // 失敗也關框：錯誤顯示在頁面上方的 ErrorBanner，框留著會擋住它
        setTarget(null);
        if (!res.ok) {
            setDeleteError(res.message ?? DELETE_FAILED);
            return;
        }
        removeItems(c => c.id === id, 1);
    }

    const colSpan = canDelete ? 5 : 4;

    return (
        <div className="w-full flex min-h-0 flex-1 flex-col gap-4">
            <PageHeader title="文章留言" description={`訪客與會員在文章下的留言，共 ${total} 筆，已載入 ${comments.length} 筆`} />

            <ErrorBanner message={failed ? LOAD_FAILED : deleteError} />

            <div className={`flex min-h-0 flex-1 flex-col transition-opacity ${isPending ? 'opacity-60' : ''}`}>
                <AdminTableContainer stickyHead fill>
                    <AdminTable className="text-sm">
                        <thead>
                            <AdminHeadRow>
                                {/* 手機（< md）只留 內容／刪除，時間・來自・文章收成內容上方一行小字：
                                    全部攤開的話「來自」被擠成一字一行（會／員／2），內容還被推出畫面 */}
                                <AdminTh className="whitespace-nowrap hidden md:table-cell">時間</AdminTh>
                                <AdminTh className="whitespace-nowrap hidden md:table-cell">來自</AdminTh>
                                <AdminTh className="md:min-w-[16rem]">內容</AdminTh>
                                <AdminTh className="whitespace-nowrap hidden md:table-cell">文章</AdminTh>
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
                                        <AdminTd className="whitespace-nowrap text-xs text-neutral-500 dark:text-neutral-400 hidden md:table-cell">
                                            {formatDateTime(c.created_at)}
                                        </AdminTd>
                                        <AdminTd className="text-xs whitespace-nowrap hidden md:table-cell">
                                            <CommentAuthor c={c} />
                                        </AdminTd>
                                        <AdminTd className="max-w-md text-neutral-800 dark:text-neutral-200">
                                            <div className="md:hidden mb-1 text-xs text-neutral-500 dark:text-neutral-400">
                                                <CommentAuthor c={c} />{' · '}{formatDateTime(c.created_at)}
                                                <CommentBlogLink c={c} className="block" />
                                            </div>
                                            <div className="whitespace-pre-wrap wrap-break-word">{c.content}</div>
                                        </AdminTd>
                                        <AdminTd className="max-w-56 text-xs hidden md:table-cell">
                                            <CommentBlogLink c={c} />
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
