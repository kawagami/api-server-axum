"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, MessageSquare, UserRound } from "lucide-react";
import ShowClientTime from "@/components/blogs/show-client-time";
import MemberAvatar from "@/components/member-avatar";
import { PublicPendingButton } from "@/components/pending-button";
import usePagedList from "@/hooks/usePagedList";
import { getBlogComments, postBlogComment } from "@/api/blog-comments.actions";
import { callAction } from "@/libs/api-error";
import type { BlogComment } from "@/types";

const CONTENT_MAX = 5000;
const LIMIT = 50;

type ErrorKey = "empty" | "rateLimit" | "invalid" | "failed";

export default function CommentSection({ blogId, isMember }: { blogId: string; isMember: boolean }) {
    const t = useTranslations("BlogComments");
    // keyOf：還沒載完時送出的新留言會先插在已載入的最後面，之後「載入更多」拿到同一則時以 server 那筆為準
    // （不給 keyOf 的話會重複出現一次，順序也錯）
    const { items: comments, total, hasMore, isPending, failed, load, loadMore, appendItems } =
        usePagedList<BlogComment>(undefined, { keyOf: (c) => c.id });
    const [content, setContent] = useState("");
    const [name, setName] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [errorKey, setErrorKey] = useState<ErrorKey | null>(null);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        load(async page => {
            const res = await getBlogComments(blogId, page, LIMIT);
            setLoaded(true);
            return res;
        });
    }, [load, blogId]);

    async function handleSubmit(e: React.FormEvent) {
        e.preventDefault();
        if (submitting) return;
        const trimmed = content.trim();
        if (!trimmed) {
            setErrorKey("empty");
            return;
        }
        setSubmitting(true);
        setErrorKey(null);
        try {
            const res = await callAction(() => postBlogComment(blogId, {
                content: trimmed,
                name: isMember ? undefined : name.trim() || undefined,
            }));
            if (res.ok) {
                appendItems([res.data]);
                setContent("");
            } else {
                // status 為 undefined = Server Action 本身沒送到（網路中斷等）
                setErrorKey(res.status === 429 ? "rateLimit" : res.status === 422 ? "invalid" : "failed");
            }
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <section className="mt-12 border-t border-neutral-200 dark:border-neutral-700 pt-8">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-neutral-800 dark:text-neutral-100 mb-6">
                <MessageSquare className="w-5 h-5" />
                {t("title")}
                {/* 總數不是已載入筆數：超過一頁（50 則）時要顯示真正的總數 */}
                {loaded && total > 0 && (
                    <span className="text-sm font-normal text-neutral-500 dark:text-neutral-400">
                        ({total})
                    </span>
                )}
            </h2>

            {/* 留言清單(舊到新) */}
            {failed ? (
                <p className="text-sm text-red-600 dark:text-red-400 py-2">{t("loadFailed")}</p>
            ) : !loaded ? (
                <div className="flex justify-center py-6 text-neutral-400">
                    <Loader2 className="w-5 h-5 animate-spin" />
                </div>
            ) : comments.length === 0 ? (
                <p className="text-sm text-neutral-500 dark:text-neutral-400 py-2">{t("empty")}</p>
            ) : (
                <ul className="flex flex-col gap-5">
                    {comments.map(c => (
                        <li key={c.id} className="flex gap-3">
                            <div className="shrink-0">
                                <MemberAvatar
                                    src={c.is_member ? c.avatar_url : null}
                                    className="w-9 h-9 rounded-full object-cover"
                                    fallback={
                                        <div className="w-9 h-9 rounded-full bg-neutral-200 dark:bg-neutral-700 flex items-center justify-center text-neutral-500 dark:text-neutral-400">
                                            <UserRound className="w-5 h-5" />
                                        </div>
                                    }
                                />
                            </div>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
                                    <span className="font-medium text-sm text-neutral-800 dark:text-neutral-100">
                                        {c.author_name || t("guest")}
                                    </span>
                                    {c.is_member && (
                                        <span className="px-1.5 py-0.5 rounded-sm text-[10px] font-medium bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300">
                                            {t("memberBadge")}
                                        </span>
                                    )}
                                    <span className="text-xs">
                                        <ShowClientTime datetimeString={c.created_at} />
                                    </span>
                                </div>
                                <p className="mt-1 text-sm text-neutral-700 dark:text-neutral-300 whitespace-pre-wrap wrap-break-word">
                                    {c.content}
                                </p>
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {hasMore && (
                <div className="flex justify-center mt-5">
                    <button
                        onClick={loadMore}
                        disabled={isPending}
                        className="px-4 py-1.5 text-sm rounded-md border border-neutral-300 dark:border-neutral-600 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50 transition-colors"
                    >
                        {t("loadMore")}
                    </button>
                </div>
            )}

            {/* 留言表單 */}
            <form onSubmit={handleSubmit} className="mt-8 flex flex-col gap-3">
                {!isMember && (
                    <input
                        type="text"
                        value={name}
                        onChange={e => setName(e.target.value)}
                        maxLength={100}
                        placeholder={t("namePlaceholder")}
                        aria-label={t("namePlaceholder")}
                        className="w-full sm:max-w-xs rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 px-3 py-2 text-sm text-neutral-800 dark:text-neutral-100 placeholder-neutral-400 transition-colors"
                    />
                )}
                {isMember && (
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("asMember")}</p>
                )}
                <textarea
                    value={content}
                    onChange={e => setContent(e.target.value)}
                    maxLength={CONTENT_MAX}
                    rows={3}
                    placeholder={t("contentPlaceholder")}
                    aria-label={t("contentPlaceholder")}
                    className="w-full rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 px-3 py-2 text-sm text-neutral-800 dark:text-neutral-100 placeholder-neutral-400 transition-colors resize-y"
                />
                {errorKey && (
                    <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t(`error.${errorKey}`)}</p>
                )}
                <div className="flex justify-end">
                    <PublicPendingButton
                        type="submit"
                        pending={submitting}
                        className="inline-flex items-center gap-2 px-5 py-2 rounded-md bg-primary-700 hover:bg-primary-800 text-white text-sm font-medium transition-colors"
                    >
                        {t("submit")}
                    </PublicPendingButton>
                </div>
            </form>
        </section>
    );
}
