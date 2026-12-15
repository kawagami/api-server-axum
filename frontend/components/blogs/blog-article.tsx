import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import rehypeHighlight from 'rehype-highlight';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { formatSiteDate } from '@/libs/public-datetime';
import { ChevronLeft, ChevronRight, Clock, Images } from 'lucide-react';
import { countImages, extractHeadings, readingMinutes, rehypeBlogTidy, tocHeadings, type Heading } from '@/libs/blog-markdown';
import PageShell from '@/components/page-shell';
import MarkdownImage from '@/components/blogs/markdown-image';
import ImageLightbox from '@/components/blogs/image-lightbox';
import type { NamedTag } from '@/libs/blog-tags';
import type { BlogNeighbor, ImagePlaceholder } from '@/types';
import 'highlight.js/styles/github-dark.css';   // 深色高亮主題，配 prose 的深色 pre 底（亮/暗模式皆一致）

/** 相簿型文章（照片多、字少）：日期列改顯示照片張數 */
const PHOTO_POST_MIN_IMAGES = 3;

function TocList({ headings }: { headings: Heading[] }) {
    return (
        <ul className="space-y-1.5 border-l border-neutral-200 dark:border-neutral-700">
            {headings.map((h, i) => (
                <li key={i} style={{ paddingLeft: `${(h.level - 2) * 0.75 + 0.75}rem` }}>
                    <a
                        href={`#${h.slug}`}
                        className="block py-0.5 text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400 transition-colors"
                    >
                        {h.text}
                    </a>
                </li>
            ))}
        </ul>
    );
}

export default async function BlogArticle({ markdown, images, comments, createdAt, updatedAt, tags, prev, next, contentLocale }: {
    markdown: string;
    images?: Record<string, ImagePlaceholder>;
    comments?: React.ReactNode;
    /** 有給才顯示日期列（後台編輯預覽不給） */
    createdAt?: string;
    updatedAt?: string;
    tags?: NamedTag[];
    /** 前一篇（較舊）／下一篇（較新）。兩個都沒給就不顯示底部導覽 */
    prev?: BlogNeighbor | null;
    next?: BlogNeighbor | null;
    /** 內容實際的語系；與頁面語系不同（沒有翻譯、顯示原文）時在文章前提示。後台編輯預覽不給 */
    contentLocale?: string;
}) {
    const allHeadings = extractHeadings(markdown);
    const headings = tocHeadings(allHeadings);
    const title = allHeadings[0]?.level === 1 ? allHeadings[0].text : undefined;
    const t = await getTranslations('BlogArticle');
    const locale = await getLocale();
    // 文章頁只顯示到日；更新日與發佈日同一天（台北時間）就不另外列
    const day = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso))
        ? formatSiteDate(iso, locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
        : null);
    const created = day(createdAt);
    const updated = day(updatedAt);
    const minutes = readingMinutes(markdown);
    const imageCount = countImages(markdown);
    // 字夠多就顯示閱讀時間；字很少但照片多（相簿文）改顯示張數
    const photoCount = minutes === null && imageCount >= PHOTO_POST_MIN_IMAGES ? imageCount : null;
    const untitled = t('untitled');
    // 這個語系沒有翻譯、顯示的是原文。語言名稱只取語言那段（zh-TW → 中文，不要「中文（台灣）」）
    const fallbackLanguage = contentLocale && contentLocale !== locale
        ? new Intl.DisplayNames(locale, { type: 'language' }).of(contentLocale.split('-')[0])
        : null;
    // 手機／平板沒有右側目錄欄：長文在標題下放一個收合的目錄。
    // 只有一個小節（相簿文的「圖片紀錄」）時沒有導覽價值，不放。
    // 標題是 markdown 裡的 h1，所以掛在 h1 後面（rehypeBlogTidy 保證只剩一個 h1）；文章沒有 h1 才放在最前面
    const mobileToc = headings.length >= 2 ? (
        <details className="not-prose lg:hidden my-6 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 px-4 py-2 text-sm">
            <summary className="cursor-pointer py-1 font-semibold text-neutral-600 dark:text-neutral-300">
                {t('toc')}
            </summary>
            <nav aria-label={t('toc')} className="mt-2 mb-1">
                <TocList headings={headings} />
            </nav>
        </details>
    ) : null;

    return (
        <PageShell width="wide">
            <div className="flex gap-8">
                {/* scroll-mt 要留出 sticky header 的高度，否則點 TOC 後標題被導航蓋住 */}
                <ImageLightbox className="max-w-prose min-w-0 flex-1">
                {fallbackLanguage && (
                    <p role="note" className="mb-4 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 px-4 py-3 text-sm text-neutral-600 dark:text-neutral-300">
                        {t('notTranslated', { language: fallbackLanguage })}
                    </p>
                )}
                <article lang={contentLocale} className="prose prose-stone dark:prose-invert prose-code:before:content-none prose-code:after:content-none max-w-prose [&_:is(h1,h2,h3,h4,h5,h6)]:scroll-mt-16.5">
                    {(created || (tags && tags.length > 0)) && (
                        <div className="not-prose mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-neutral-500 dark:text-neutral-400">
                            {created && <time dateTime={createdAt}>{created}</time>}
                            {updated && updated !== created && (
                                <span>
                                    {t('updated')} <time dateTime={updatedAt}>{updated}</time>
                                </span>
                            )}
                            {tags?.map(({ slug, name }) => (
                                <Link
                                    key={slug}
                                    href={{ pathname: '/blogs', query: { tag: slug } }}
                                    className="rounded-sm bg-primary-100 px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-200 dark:bg-primary-900 dark:text-primary-300 dark:hover:bg-primary-800"
                                >
                                    {name}
                                </Link>
                            ))}
                            {minutes !== null && (
                                <span className="inline-flex items-center gap-1">
                                    <Clock size={14} aria-hidden="true" />
                                    {t('readingTime', { minutes })}
                                </span>
                            )}
                            {photoCount !== null && (
                                <span className="inline-flex items-center gap-1">
                                    <Images size={14} aria-hidden="true" />
                                    {t('photos', { count: photoCount })}
                                </span>
                            )}
                        </div>
                    )}
                    {!title && mobileToc}
                    <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        rehypePlugins={[rehypeSlug, rehypeHighlight, [rehypeBlogTidy, { title }]]}
                        components={{
                            h1: ({ children, id }) => (
                                <>
                                    <h1 id={id}>{children}</h1>
                                    {title && mobileToc}
                                </>
                            ),
                            img: ({ src, alt }) => (
                                <MarkdownImage src={src} alt={alt} images={images} zoomLabel={t('zoomImage', { alt: alt || '' })} />
                            ),
                        }}
                    >
                        {markdown}
                    </ReactMarkdown>
                </article>
                </ImageLightbox>

                {headings.length > 0 && (
                    <aside className="hidden lg:block w-56 shrink-0 self-start sticky top-16.5 max-h-[calc(100svh-(--spacing(20.5)))] overflow-y-auto">
                        <nav aria-label={t('toc')} className="text-sm">
                            <p className="font-semibold text-neutral-500 dark:text-neutral-400 mb-2">{t('toc')}</p>
                            <TocList headings={headings} />
                        </nav>
                    </aside>
                )}
            </div>

            {/* 讀完的下一步：前後篇與回列表，不然看完只能離開 */}
            {(prev || next) && (
                <nav aria-label={t('postNav')} className="max-w-prose mt-12 border-t border-neutral-200 dark:border-neutral-700 pt-6">
                    <div className="grid gap-3 sm:grid-cols-2">
                        {prev ? (
                            <Link
                                href={`/blogs/${prev.id}`}
                                rel="prev"
                                className="group flex flex-col gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 p-4 hover:border-primary-500 dark:hover:border-primary-400 transition-colors"
                            >
                                <span className="inline-flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                                    <ChevronLeft size={14} aria-hidden="true" />
                                    {t('prevPost')}
                                </span>
                                <span className="font-semibold text-neutral-800 dark:text-neutral-100 line-clamp-2 group-hover:text-primary-700 dark:group-hover:text-primary-300">
                                    {prev.title || untitled}
                                </span>
                            </Link>
                        ) : <div className="hidden sm:block" />}
                        {next && (
                            <Link
                                href={`/blogs/${next.id}`}
                                rel="next"
                                className="group flex flex-col items-end gap-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white/60 dark:bg-neutral-800/60 p-4 text-right hover:border-primary-500 dark:hover:border-primary-400 transition-colors"
                            >
                                <span className="inline-flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                                    {t('nextPost')}
                                    <ChevronRight size={14} aria-hidden="true" />
                                </span>
                                <span className="font-semibold text-neutral-800 dark:text-neutral-100 line-clamp-2 group-hover:text-primary-700 dark:group-hover:text-primary-300">
                                    {next.title || untitled}
                                </span>
                            </Link>
                        )}
                    </div>
                    <p className="mt-4 text-center">
                        <Link href="/blogs" className="inline-block py-1 text-sm font-semibold text-primary-700 dark:text-primary-300 hover:underline">
                            {t('backToList')}
                        </Link>
                    </p>
                </nav>
            )}

            {comments && <div className="max-w-prose">{comments}</div>}
        </PageShell>
    );
}
