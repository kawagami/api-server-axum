import type { Metadata } from '@/types';
import { getTranslations } from '@/i18n/messages';
import { localeAlternates, DEFAULT_OG_IMAGES } from '@/libs/seo';
import FeatureCard from '@/components/feature-card';
import PageShell from '@/components/page-shell';
import PageTitle from '@/components/page-title';
import { filterNavByFeatures, type SiteNavItem } from '@/libs/site-nav';
import { getPublicSettings } from '@/api/settings';
import { resolveEnabledFeatures } from '@/libs/enabled-features';

/**
 * `/tools` 與 `/games` 這類索引頁：標題＋依功能開關過濾後的卡片格。
 * 清單來自 `libs/site-nav.ts`；文案在 `namespace` 的 `title` / `intro` / `meta*` / `items.<key>`，卡片標題沿用 Header 的 labelKey。
 */
interface HubConfig {
    namespace: 'ToolsHub' | 'GamesHub';
    path: string;
    items: readonly SiteNavItem[];
}

export async function navHubMetadata({ namespace, path }: HubConfig, locale: string): Promise<Metadata> {
    const t = await getTranslations({ locale, namespace });
    return {
        title: t('metaTitle'),
        description: t('metaDescription'),
        alternates: localeAlternates(locale, path),
        openGraph: {
            images: DEFAULT_OG_IMAGES,
            type: 'website',
            title: t('metaTitle'),
            description: t('metaDescription'),
            url: `/${locale}${path}`,
        },
    };
}

export default async function NavHubPage({ namespace, items }: HubConfig) {
    const [t, tHeader, settings] = await Promise.all([
        getTranslations(namespace),
        getTranslations('Header'),
        getPublicSettings(),
    ]);
    const visible = filterNavByFeatures(items, resolveEnabledFeatures(settings.enabled_features));

    return (
        <PageShell width="wide" className="flex flex-col gap-8">
            <PageTitle variant="hero" title={t('title')} description={t('intro')} />
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {visible.map(({ key, href, labelKey, icon }) => (
                    <FeatureCard
                        key={key}
                        href={href}
                        icon={icon}
                        title={tHeader(labelKey)}
                        desc={t(`items.${key}`)}
                    />
                ))}
            </section>
        </PageShell>
    );
}
