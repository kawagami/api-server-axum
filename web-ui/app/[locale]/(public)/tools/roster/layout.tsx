import type { Metadata } from '@/types';
import { getTranslations } from '@/i18n/messages';
import { localeAlternates } from '@/libs/seo';

// metadata 放 layout：page.tsx 有 metadata 就不能用 hook（view/ 另有自己的 noindex metadata）
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const [tHeader, tHub] = await Promise.all([
        getTranslations({ locale, namespace: 'Header' }),
        getTranslations({ locale, namespace: 'ToolsHub' }),
    ]);

    return {
        title: tHeader('toolRoster'),
        description: tHub('items.roster'),
        alternates: localeAlternates(locale, '/tools/roster'),
    };
}

export default function Layout({ children }: { children: React.ReactNode }) {
    return children;
}
