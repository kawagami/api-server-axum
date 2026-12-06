import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSlug from 'rehype-slug';
import rehypeHighlight from 'rehype-highlight';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { plainSpaces } from '@/libs/intl-spaces';
import { extractHeadings, rehypeBlogTidy, tocHeadings } from '@/libs/blog-markdown';
import PageShell from '@/components/page-shell';
import MarkdownImage from '@/components/blogs/markdown-image';
import type { ImagePlaceholder } from '@/types';
import 'highlight.js/styles/github-dark.css';   // 深色高亮主題，配 prose 的深色 pre 底（亮/暗模式皆一致）

/** 文章頁只顯示到日；更新日與發佈日同一天（台北時間）就不另外列 */
function dayFormatter(locale: string) {
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Taipei' });
}

export default async function BlogArticle({ markdown, images, comments, createdAt, updatedAt, tags }: {
    markdown: string;
    images?: Record<string, ImagePlaceholder>;
    comments?: React.ReactNode;
    /** 有給才顯示日期列（後台編輯預覽不給） */
    createdAt?: string;
    updatedAt?: string;
    tags?: string[];
}) {
    const allHeadings = extractHeadings(markdown);
    const headings = tocHeadings(allHeadings);
    const title = allHeadings[0]?.level === 1 ? allHeadings[0].text : undefined;
    const t = await getTranslations('BlogArticle');
    const fmt = dayFormatter(await getLocale());
    const day = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? plainSpaces(fmt.format(new Date(iso))) : null);
    const created = day(createdAt);
    const updated = day(updatedAt);

    return (
        <PageShell width="wide">
            <div className="flex gap-8">
                {/* scroll-mt 要留出 sticky header 的高度，否則點 TOC 後標題被導航蓋住 */}
                <article className="prose prose-stone dark:prose-invert prose-code:before:content-none prose-code:after:content-none max-w-prose min-w-0 flex-1 [&_:is(h1,h2,h3,h4,h5,h6)]:scroll-mt-16.5">
                    {(created || (tags && tags.length > 0)) && (
                        <div className="not-prose mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-neutral-500 dark:text-neutral-400">
                            {created && <time dateTime={createdAt}>{created}</time>}
                            {updated && updated !== created && (
                                <span>
                                    {t('updated')} <time dateTime={updatedAt}>{updated}</time>
                                </span>
                            )}
                            {tags?.map((tag) => (
                                <Link
                                    key={tag}
                                    href={{ pathname: '/blogs', query: { tag } }}
                                    className="rounded-sm bg-primary-100 px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-200 dark:bg-primary-900 dark:text-primary-300 dark:hover:bg-primary-800"
                                >
                                    {tag}
                                </Link>
                            ))}
                        </div>
                    )}
                    <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        rehypePlugins={[rehypeSlug, rehypeHighlight, [rehypeBlogTidy, { title }]]}
                        components={{
                            img: ({ src, alt }) => <MarkdownImage src={src} alt={alt} images={images} />
                        }}
                    >
                        {markdown}
                    </ReactMarkdown>
                </article>

                {headings.length > 0 && (
                    <aside className="hidden lg:block w-56 shrink-0 self-start sticky top-16.5 max-h-[calc(100svh-(--spacing(20.5)))] overflow-y-auto">
                        <nav className="text-sm">
                            <p className="font-semibold text-neutral-500 dark:text-neutral-400 mb-2">{t('toc')}</p>
                            <ul className="space-y-1.5 border-l border-neutral-200 dark:border-neutral-700">
                                {headings.map((h, i) => (
                                    <li key={i} style={{ paddingLeft: `${(h.level - 2) * 0.75 + 0.75}rem` }}>
                                        <a
                                            href={`#${h.slug}`}
                                            className="block text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400 transition-colors"
                                        >
                                            {h.text}
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        </nav>
                    </aside>
                )}
            </div>

            {comments && <div className="max-w-prose">{comments}</div>}
        </PageShell>
    );
}
