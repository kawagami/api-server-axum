import { useCallback, useEffect, useState } from "react";
import { Link } from "@/runtime/router";
import { ExternalLink, Eye, EyeOff, Loader2, Trash2 } from "lucide-react";
import { getAdminBlogs, deleteBlog, setBlogHidden } from "@/api/blogs.actions";
import { callAction } from "@/libs/api-error";
import { CreateButton } from "@/components/blogs/blog-action-buttons";
import HiddenBadge from "@/components/blogs/hidden-badge";
import TagManager, { type AdminTag } from "@/components/blogs/tag-manager";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import AdminTableContainer from "@/components/admin/admin-table-container";
import ConfirmDialog from "@/components/confirm-dialog";
import ErrorBanner, { LOAD_FAILED, DELETE_FAILED } from "@/components/admin/error-banner";
import PageHeader from "@/components/admin/page-header";
import usePagedList from "@/hooks/usePagedList";
import useFilterUrl from "@/hooks/useFilterUrl";
import { formatDateTime } from "@/libs/admin-datetime";
import type { AdminBlogListItem } from "@/types";
import { nameTags } from "@/libs/blog-tags";
import { ADMIN_FILTER_INPUT } from "@/libs/input-styles";
import PendingButton from "@/components/pending-button";

const LIMIT = 50;

interface Filters {
    q: string;
    tag: string;
    sort: string;
}

const defaultFilters: Filters = { q: '', tag: '', sort: '' };

/** 沒有任何 h1 的文章（草稿、只有內文）在清單裡全長一樣，補 id 前 8 碼才分得出是哪一篇 */
function blogTitle(blog: AdminBlogListItem): string {
    return blog.title ?? `未命名文章 · ${blog.id.slice(0, 8)}`;
}

export default function BlogsClient({
    tags,
    canUpdate,
    canDelete,
    canManageTags,
}: {
    tags: AdminTag[];
    canUpdate: boolean;
    canDelete: boolean;
    canManageTags: boolean;
}) {
    const { items: blogs, setItems, removeItems, total, hasMore, isPending, failed, load, loadMore } =
        usePagedList<AdminBlogListItem>();
    const { initial, write } = useFilterUrl(defaultFilters);
    const [filters, setFilters] = useState<Filters>(initial);
    const [target, setTarget] = useState<AdminBlogListItem | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [togglingId, setTogglingId] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);

    const runQuery = useCallback((next: Filters) => {
        load(page => getAdminBlogs({ ...next, page, per_page: LIMIT }));
    }, [load]);

    useEffect(() => {
        // 初次載入沿用 URL 帶進來的條件（重新整理 / 貼連結不掉查詢）
        runQuery(initial);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [runQuery]);

    function handleSearch() {
        if (isPending) return;
        write(filters);
        runQuery(filters);
    }

    function handleReset() {
        setFilters(defaultFilters);
        write(defaultFilters);
        runQuery(defaultFilters);
    }

    function pickTag(tag: string) {
        const next = { ...filters, tag };
        setFilters(next);
        write(next);
        runQuery(next);
    }

    async function handleDelete(blog: AdminBlogListItem) {
        if (deletingId) return;
        setActionError(null);
        setDeletingId(blog.id);
        const res = await callAction(() => deleteBlog(blog.id));
        setDeletingId(null);
        // 失敗也關框：錯誤顯示在頁面上方的 ErrorBanner，框留著會擋住它
        setTarget(null);
        if (!res.ok) {
            // 後端原因（例如 403 缺 blog:delete）照實顯示；沒送達才用通用文案
            setActionError(res.message ?? DELETE_FAILED);
            return;
        }
        // 就地移除（total 一起扣），不 router.refresh() 重抓整頁
        removeItems(b => b.id === blog.id, 1);
    }

    // 隨時能切回來，所以不跳確認框
    async function handleToggleHidden(blog: AdminBlogListItem) {
        if (togglingId) return;
        const hidden = !blog.hidden;
        setActionError(null);
        setTogglingId(blog.id);
        const res = await callAction(() => setBlogHidden(blog.id, hidden));
        setTogglingId(null);
        if (!res.ok) {
            setActionError(res.message ?? `${hidden ? '隱藏' : '公開'}失敗，請稍後再試`);
            return;
        }
        setItems(items => items.map(b => b.id === blog.id ? { ...b, hidden } : b));
    }

    const filtered = Boolean(filters.q || filters.tag || filters.sort);

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-4">
            <PageHeader
                title="文章"
                description={filtered ? `符合條件 ${total} 篇` : `共 ${total} 篇`}
                actions={canUpdate ? <CreateButton /> : undefined}
            />

            {/* Filter bar */}
            <div className="flex shrink-0 flex-wrap gap-2 items-end bg-neutral-50 dark:bg-neutral-800/50 rounded-lg p-3 border border-neutral-200 dark:border-neutral-700">
                <div className="flex flex-col gap-1">
                    <label htmlFor="blog-q" className="text-xs text-neutral-500 dark:text-neutral-400">
                        關鍵字（標題與內文）
                    </label>
                    {/* maxLength 對齊後端 services::blogs::MAX_SEARCH_LEN（100 字） */}
                    <input
                        id="blog-q"
                        type="text"
                        maxLength={100}
                        value={filters.q}
                        onChange={e => setFilters(f => ({ ...f, q: e.target.value }))}
                        onKeyDown={e => e.key === 'Enter' && !e.nativeEvent.isComposing && handleSearch()}
                        placeholder="axum"
                        className={`${ADMIN_FILTER_INPUT} w-48`}
                    />
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="blog-tag" className="text-xs text-neutral-500 dark:text-neutral-400">標籤</label>
                    <select
                        id="blog-tag"
                        value={filters.tag}
                        onChange={e => setFilters(f => ({ ...f, tag: e.target.value }))}
                        className={`${ADMIN_FILTER_INPUT} w-40`}
                    >
                        <option value="">全部</option>
                        {tags.filter(({ count }) => count > 0).map(({ slug, name, count }) => (
                            <option key={slug} value={slug}>{name}（{count}）</option>
                        ))}
                    </select>
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="blog-sort" className="text-xs text-neutral-500 dark:text-neutral-400">排序</label>
                    <select
                        id="blog-sort"
                        value={filters.sort}
                        onChange={e => setFilters(f => ({ ...f, sort: e.target.value }))}
                        className={`${ADMIN_FILTER_INPUT} w-36`}
                    >
                        <option value="">最新建立</option>
                        <option value="updated">最近更新</option>
                        <option value="oldest">最早建立</option>
                    </select>
                </div>
                <div className="flex gap-2">
                    <button
                        onClick={handleSearch}
                        disabled={isPending}
                        className="px-4 py-1.5 text-sm font-medium rounded-sm bg-primary-700 hover:bg-primary-800 text-white disabled:opacity-50 transition-colors"
                    >
                        搜尋
                    </button>
                    <button
                        onClick={handleReset}
                        disabled={isPending}
                        className="px-4 py-1.5 text-sm font-medium rounded-sm bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-600 disabled:opacity-50 transition-colors"
                    >
                        重設
                    </button>
                </div>
            </div>

            {canManageTags && (
                <div className="shrink-0">
                    {/* 合併、刪除、改代號會改到每一列的標籤，故一併重載清單 */}
                    <TagManager tags={tags} onChanged={() => runQuery(filters)} />
                </div>
            )}

            <ErrorBanner message={failed ? LOAD_FAILED : actionError} />

            <div className={`flex min-h-0 flex-1 flex-col transition-opacity ${isPending ? 'opacity-60' : ''}`}>
                <AdminTableContainer stickyHead fill>
                    <AdminTable className="text-sm table-fixed md:min-w-lg">
                        <thead>
                            <AdminHeadRow>
                                <AdminTh>標題</AdminTh>
                                <AdminTh className="w-[16em] hidden lg:table-cell">標籤</AdminTh>
                                <AdminTh className="w-[11em] hidden xl:table-cell">建立</AdminTh>
                                <AdminTh className="w-[11em] hidden md:table-cell">更新</AdminTh>
                                <AdminTh className="w-[9em]">操作</AdminTh>
                            </AdminHeadRow>
                        </thead>
                        <tbody>
                            {blogs.length === 0 ? (
                                <AdminEmptyRow colSpan={5}>
                                    {isPending ? '載入中…' : filtered ? (
                                        <>
                                            沒有符合條件的文章。
                                            <button onClick={handleReset} className="ml-1 text-primary-700 dark:text-primary-300 hover:underline">
                                                清除條件
                                            </button>
                                        </>
                                    ) : canUpdate ? (
                                        <div className="flex flex-col items-center gap-3">
                                            <span>還沒有文章。</span>
                                            <CreateButton label="建立第一篇" />
                                        </div>
                                    ) : '目前沒有文章'}
                                </AdminEmptyRow>
                            ) : (
                                blogs.map(blog => (
                                    <AdminRow key={blog.id}>
                                        <AdminTd>
                                            {/* 標題本身就是編輯連結：中鍵開新分頁、複製連結、hover 看網址都要靠真的 <a>。
                                                最多兩行（單行 truncate 的話手機上只剩「Docker 多…」幾個字） */}
                                            <Link
                                                href={`/admin/blogs/${blog.id}`}
                                                title={blogTitle(blog)}
                                                className="line-clamp-2 wrap-break-word font-medium text-neutral-800 dark:text-neutral-100 hover:text-primary-700 dark:hover:text-primary-300 hover:underline"
                                            >
                                                {blogTitle(blog)}
                                            </Link>
                                            {blog.hidden && <HiddenBadge />}
                                            <span className="mt-0.5 block text-xs text-neutral-500 dark:text-neutral-400 md:hidden">
                                                {formatDateTime(blog.updated_at)} 更新
                                            </span>
                                        </AdminTd>
                                        <AdminTd className="hidden lg:table-cell">
                                            <div className="flex flex-wrap gap-1">
                                                {blog.tags.length === 0 && <span className="text-xs text-neutral-400">—</span>}
                                                {nameTags(blog.tags, tags, "zh-TW").map(({ slug, name }) => (
                                                    <button
                                                        key={slug}
                                                        onClick={() => pickTag(slug)}
                                                        title={`只看「${name}」`}
                                                        className="px-1.5 py-0.5 rounded-sm text-[11px] bg-primary-50 dark:bg-primary-900/40 border border-primary-200 dark:border-primary-800 text-neutral-700 dark:text-neutral-200 hover:border-primary-400 transition-colors"
                                                    >
                                                        {name}
                                                    </button>
                                                ))}
                                            </div>
                                        </AdminTd>
                                        <AdminTd className="whitespace-nowrap text-xs text-neutral-500 dark:text-neutral-400 hidden xl:table-cell">
                                            {formatDateTime(blog.created_at)}
                                        </AdminTd>
                                        <AdminTd className="whitespace-nowrap text-xs text-neutral-500 dark:text-neutral-400 hidden md:table-cell">
                                            {formatDateTime(blog.updated_at)}
                                        </AdminTd>
                                        <AdminTd className="whitespace-nowrap">
                                            <div className="flex items-center gap-1">
                                                {/* 隱藏的文章沒有公開頁；留同寬的空位，各列按鈕才對得齊 */}
                                                {blog.hidden ? <span className="w-6.5 shrink-0" /> : (
                                                    <Link
                                                        href={`/zh-TW/blogs/${blog.id}`}
                                                        target="_blank"
                                                        title="在新分頁看公開頁"
                                                        aria-label={`查看公開頁：${blogTitle(blog)}`}
                                                        className="p-1.5 rounded-sm text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors"
                                                    >
                                                        <ExternalLink className="w-3.5 h-3.5" />
                                                    </Link>
                                                )}
                                                {canUpdate && (
                                                    <button
                                                        onClick={() => handleToggleHidden(blog)}
                                                        disabled={togglingId !== null}
                                                        aria-busy={togglingId === blog.id}
                                                        title={blog.hidden ? '重新公開' : '隱藏（前台看不到，連結也打不開）'}
                                                        aria-label={`${blog.hidden ? '公開' : '隱藏'} ${blogTitle(blog)}`}
                                                        className="p-1.5 rounded-sm text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-300 disabled:cursor-not-allowed transition-colors"
                                                    >
                                                        {togglingId === blog.id
                                                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                            : blog.hidden
                                                                ? <EyeOff className="w-3.5 h-3.5" />
                                                                : <Eye className="w-3.5 h-3.5" />}
                                                    </button>
                                                )}
                                                {canDelete && (
                                                    <button
                                                        onClick={() => setTarget(blog)}
                                                        aria-label={`刪除 ${blogTitle(blog)}`}
                                                        className="p-1.5 rounded-sm text-neutral-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </AdminTd>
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
                    title="刪除這篇文章？"
                    confirmLabel="刪除"
                    busyLabel="刪除中…"
                    busy={deletingId === target.id}
                    onClose={() => setTarget(null)}
                    onConfirm={() => handleDelete(target)}
                >
                    將刪除「<span className="font-medium text-neutral-900 dark:text-neutral-100">{blogTitle(target)}</span>」
                    及其上傳的圖片，此操作無法復原。
                </ConfirmDialog>
            )}
        </div>
    );
}
