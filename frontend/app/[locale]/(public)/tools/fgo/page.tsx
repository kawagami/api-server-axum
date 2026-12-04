import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { localeAlternates } from '@/libs/seo';
import PageShell from '@/components/page-shell';
import PageTitle from '@/components/page-title';
import FgoPlanner from './fgo-planner';

// 標題用 Header 的工具名、描述用 /tools 卡片的說明，維持單一來源
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const [tHeader, tHub] = await Promise.all([
        getTranslations({ locale, namespace: 'Header' }),
        getTranslations({ locale, namespace: 'ToolsHub' }),
    ]);

    return {
        title: tHeader('toolFgo'),
        description: tHub('items.fgo'),
        alternates: localeAlternates(locale, '/tools/fgo'),
    };
}

// 遊戲資料由瀏覽器直接向 Atlas Academy 抓（見 _atlas/client.ts），server 端只出外殼
export default async function FgoPage() {
    const t = await getTranslations('FgoPlanner');

    return (
        <PageShell width="wide" className="flex flex-col gap-6">
            <PageTitle title={t('title')} description={t('intro')} />
            <FgoPlanner />
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{t('dataNote')}</p>
        </PageShell>
    );
}
