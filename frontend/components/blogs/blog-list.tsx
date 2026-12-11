import { getBlogs, getBlogTagCounts } from '@/api/blogs';
import BlogListCard from '@/components/blogs/blog-list-card';
import TagFilterBar from '@/components/blogs/tag-filter-bar';
import Pagination from '@/components/blogs/pagination';
import BlogSearchBar from '@/components/blogs/blog-search-bar';
import BlogEmptyReset from '@/components/blogs/blog-empty-reset';
import PageShell from '@/components/page-shell';
import { getTranslations } from 'next-intl/server';
import { Suspense } from 'react';

interface Props {
    selectedTag?: string | null
    page?: number
    /** 關鍵字搜尋（比對文章內容） */
    q?: string | null
    /** 排序：oldest = 舊到新；其餘 = 新到舊 */
    sort?: string | null
    /** 作者頁：只列此 admin（users.name）的文章，並顯示作者標題 */
    author?: string | null
}

const PER_PAGE = 10;

export default async function BlogList({ selectedTag = null, page: rawPage = 1, q = null, sort = null, author = null }: Props) {
    // ?page=abc / 0 / 小數 → 1。後端對非整數 page 回 400，以前整頁掉進錯誤頁（2026-12-06 巡檢）
    const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
    const filtered = !!selectedTag || !!q;
    const [{ data: blogs, total }, tags, scopeTotal, t] = await Promise.all([
        getBlogs({ page, per_page: PER_PAGE, tag: selectedTag, author, q, sort }),
        getBlogTagCounts(author),
        // 側欄「全部」＝這個範圍（全站或作者頁）的文章總數。以前拿各標籤篇數加總：
        // 一篇兩個標籤算兩次、沒標籤的不算（2026-12-06 線上 27 vs 實際 28）。
        // 沒選標籤／關鍵字時本頁的 total 就是答案，不必多打一次
        filtered
            ? getBlogs({ page: 1, per_page: 1, author }).then((r) => r.total).catch(() => null)
            : Promise.resolve(null),
        getTranslations('BlogList'),
    ]);
    const allCount = filtered ? scopeTotal : total;
    // 側欄依篇數排（多的在前），同篇數再依名稱。後端回的是字母序：英文標籤全排在前面，
    // 篇數最多的「食記」反而沉到最底（2026-12-11 巡檢）
    const sortedTags = [...tags].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    // 篩選中要講清楚「現在看的是什麼」：以前搜尋後側欄「全部」照亮、也沒有筆數，看不出有在篩選
    const resultsText = selectedTag && q
        ? t('resultsBoth', { tag: selectedTag, q, count: total })
        : selectedTag
            ? t('resultsTag', { tag: selectedTag, count: total })
            : q
                ? t('resultsSearch', { q, count: total })
                : null;

    const totalPages = Math.ceil(total / PER_PAGE);
    // 單一作者的站每張卡都寫「作者: kawa」只是雜訊；這頁出現兩位以上作者才顯示（作者頁本身不顯示）
    const showAuthor = !author && new Set(blogs.map((b) => b.author_name).filter(Boolean)).size > 1;

    return (
        <PageShell className="flex flex-col gap-4">
            {/* 作者頁的標題看得到，直接當 h1；一般列表的 h1 只給螢幕閱讀器（原本作者頁兩個都有，會念兩次） */}
            {author ? (
                <h1 className="text-center text-lg font-semibold text-neutral-700 dark:text-neutral-200">
                    {t('authorHeading', { author })}
                </h1>
            ) : (
                <h1 className="sr-only">{t('heading')}</h1>
            )}
            <Suspense>
                <BlogSearchBar q={q ?? ''} sort={sort ?? ''} />
            </Suspense>
            <div className="flex gap-6">
                <div className="flex-1 min-w-0 flex flex-col gap-4">
                    {tags.length > 0 && (
                        <div className="sm:hidden">
                            <TagFilterBar tags={sortedTags} selectedTag={selectedTag} variant="bar" />
                        </div>
                    )}
                    {resultsText && blogs.length > 0 && (
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-1">
                            <p role="status" className="text-sm text-neutral-600 dark:text-neutral-300">{resultsText}</p>
                            <BlogEmptyReset className="" />
                        </div>
                    )}
                    {blogs.length === 0 ? (
                        <div className="text-center text-neutral-500 dark:text-neutral-400 py-16">
                            <p>{t('empty')}</p>
                            {(selectedTag || q) && <BlogEmptyReset />}
                        </div>
                    ) : (
                        blogs.map((blog) => (
                            <BlogListCard
                                key={blog.id}
                                id={blog.id}
                                toc={blog.tocs[0] || t('untitled')}
                                excerpt={blog.excerpt}
                                tags={blog.tags || []}
                                created_at={blog.created_at ?? ''}
                                updated_at={blog.updated_at ?? ''}
                                author_name={showAuthor ? (blog.author_name ?? null) : null}
                                cover={blog.cover ?? null}
                                image_count={blog.image_count ?? 0}
                            />
                        ))
                    )}
                    <Suspense>
                        <Pagination page={page} totalPages={totalPages} />
                    </Suspense>
                </div>
                {/* body 捲動 + header sticky 之後，標籤欄才能真的黏住（top = header 50px + 呼吸 16px） */}
                <aside className="hidden sm:block w-44 shrink-0 self-start sticky top-16.5 max-h-[calc(100svh-(--spacing(20.5)))] overflow-y-auto">
                    <Suspense>
                        <TagFilterBar tags={sortedTags} selectedTag={selectedTag} totalCount={allCount} />
                    </Suspense>
                </aside>
            </div>
        </PageShell>
    );
}
