import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import BlogList from '@/components/blogs/blog-list';
import { localeAlternates, DEFAULT_OG_IMAGES } from '@/libs/seo';

interface Props {
    params: Promise<{ locale: string; name: string }>
    searchParams: Promise<{ tag?: string; page?: string; q?: string; sort?: string }>
}

/**
 * 動態參數的解碼狀態不一致（Next 16.4 實測）：`generateMetadata` 拿到的已解碼（「100% 作者」），
 * 頁面元件拿到的卻是原始編碼（「100%25%20%E4%BD%9C%E8%80%85」）。以前兩邊都直接 decodeURIComponent，
 * 作者名含 `%` 時 metadata 那邊對已解碼字串再解一次 → URIError，整頁崩掉（2026-12-06 巡檢）。
 * 所以解不開就用原值；組網址時再編碼回去
 */
function authorFromParam(raw: string): string {
    try {
        return decodeURIComponent(raw);
    } catch {
        return raw;
    }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { locale, name } = await params;
    const author = authorFromParam(name);
    const path = `/blogs/author/${encodeURIComponent(author)}`;
    const t = await getTranslations({ locale, namespace: 'BlogList' });

    const title = t('metaAuthorTitle', { author });

    return {
        title,
        description: t('metaDescription'),
        alternates: localeAlternates(locale, path),
        openGraph: {
            images: DEFAULT_OG_IMAGES,
            type: 'website',
            title,
            description: t('metaDescription'),
            url: `/${locale}${path}`,
        },
    };
}

export default async function AuthorBlogsPage({ params, searchParams }: Props) {
    const { name } = await params;
    const author = authorFromParam(name);
    const { tag, page, q, sort } = await searchParams;
    return (
        <BlogList
            author={author}
            selectedTag={tag ?? null}
            page={page ? Number(page) : 1}
            q={q ?? null}
            sort={sort ?? null}
        />
    );
}
