import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { localeAlternates } from '@/libs/seo';
import ScopedMessages from "@/components/i18n/scoped-messages";

// metadata 放 layout：與補 `Roster` namespace 的 ScopedMessages 同處（view/ 另有自己的 noindex metadata）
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
    return <ScopedMessages segment="tools/roster">{children}</ScopedMessages>;
}
