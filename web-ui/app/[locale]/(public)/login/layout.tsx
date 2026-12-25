import type { Metadata } from '@/types';
import { getTranslations } from '@/i18n/messages';
import { localeAlternates } from '@/libs/seo';

// page.tsx 有用 hook，不能 export metadata（會被當成載入函式），所以放這裡
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations({ locale, namespace: 'Login' });

    return {
        title: t('metaTitle'),
        description: t('metaDescription'),
        alternates: localeAlternates(locale, '/login'),
    };
}

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
