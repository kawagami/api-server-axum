import { getBlogs, getBlogTagCounts, getBlogTags } from '@/api/blogs';
import BlogListCard from '@/components/blogs/blog-list-card';
import TagFilterBar from '@/components/blogs/tag-filter-bar';
import Pagination from '@/components/blogs/pagination';
import BlogSearchBar from '@/components/blogs/blog-search-bar';
import BlogEmptyReset from '@/components/blogs/blog-empty-reset';
import PageShell from '@/components/page-shell';
import { redirect } from '@/i18n/navigation';
import { findTag, nameTags } from '@/libs/blog-tags';
import { getLocale, getTranslations } from 'next-intl/server';
import { Suspense } from 'react';

interface Props {
    /** 網址的 ?tag=：代號；給名稱（舊網址）會轉到代號的網址 */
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
    // ?page=abc / 0 / 小數 → 1（後端對非整數 page 回 400，整頁會掉進錯誤頁）
    const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
    const locale = await getLocale();
    const allTags = await getBlogTags();
    const canonicalTag = selectedTag ? findTag(selectedTag, allTags)?.slug : undefined;
    if (canonicalTag && canonicalTag !== selectedTag) {
        redirect({
            href: {
                pathname: author ? `/blogs/author/${encodeURIComponent(author)}` : '/blogs',
                query: { tag: canonicalTag, ...(q && { q }), ...(sort && { sort }), ...(page > 1 && { page }) },
            },
            locale,
        });
    }
    // 側欄：tags 後端已依篇數排好；「全部」用後端的 total（範圍內文章總數，不是各標籤加總）
    const [{ data: blogs, total }, { total: allCount, tags: counts }, t] = await Promise.all([
        getBlogs({ page, per_page: PER_PAGE, tag: selectedTag, author, q, sort, locale }),
        getBlogTagCounts(author),
        getTranslations('BlogList'),
    ]);
    const names = nameTags(counts.map((c) => c.tag), allTags, locale);
    const tags = counts.map(({ count }, i) => ({ ...names[i], count }));
    const selectedName = selectedTag && nameTags([selectedTag], allTags, locale)[0].name;
    // 篩選中要講清楚「現在看的是什麼」：側欄「全部」照亮、又沒有筆數的話，看不出有在篩選
    const resultsText = selectedName && q
        ? t('resultsBoth', { tag: selectedName, q, count: total })
        : selectedName
            ? t('resultsTag', { tag: selectedName, count: total })
            : q
                ? t('resultsSearch', { q, count: total })
                : null;

    const totalPages = Math.ceil(total / PER_PAGE);
    // 單一作者的站每張卡都寫「作者: kawa」只是雜訊；這頁出現兩位以上作者才顯示（作者頁本身不顯示）
    const showAuthor = !author && new Set(blogs.map((b) => b.author_name).filter(Boolean)).size > 1;

    return (
        <PageShell className="flex flex-col gap-4">
            {/* 作者頁的標題看得到，直接當 h1；一般列表的 h1 只給螢幕閱讀器（作者頁兩個都放的話會念兩次） */}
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
                            <TagFilterBar tags={tags} selectedTag={selectedTag} variant="bar" />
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
                                toc={blog.title ?? t('untitled')}
                                excerpt={blog.excerpt}
                                tags={nameTags(blog.tags || [], allTags, locale)}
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
                        <TagFilterBar tags={tags} selectedTag={selectedTag} totalCount={allCount} />
                    </Suspense>
                </aside>
            </div>
        </PageShell>
    );
}
