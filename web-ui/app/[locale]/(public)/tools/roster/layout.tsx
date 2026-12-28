import type { Metadata } from '@/types';
import { getTranslations } from '@/i18n/messages';
import { localeAlternates } from '@/libs/seo';

// 排班頁的 metadata（view/ 另有自己的 noindex metadata）
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const [t, tHub] = await Promise.all([
        getTranslations({ locale, namespace: 'Roster' }),
        getTranslations({ locale, namespace: 'ToolsHub' }),
    ]);

    return {
        title: t('metaTitle'),
        description: tHub('items.roster'),
        alternates: localeAlternates(locale, '/tools/roster'),
    };
}

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
