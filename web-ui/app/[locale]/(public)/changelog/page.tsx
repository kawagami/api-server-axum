import type { Metadata } from "@/types";
import { getTranslations } from "@/i18n/messages";
import PageShell from "@/components/page-shell";
import PageTitle from "@/components/page-title";
import GithubMark from "@/components/github-mark";
import { localeAlternates, DEFAULT_OG_IMAGES } from "@/libs/seo";
import { getChangelog } from "@/api/github";
import { CHANGELOG_REPO } from "@/libs/changelog";
import ChangelogList from "./changelog-list";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations({ locale, namespace: "Changelog" });

    return {
        title: t("metaTitle"),
        description: t("metaDescription"),
        alternates: localeAlternates(locale, "/changelog"),
        openGraph: {
            images: DEFAULT_OG_IMAGES,
            type: "website",
            title: t("metaTitle"),
            description: t("metaDescription"),
            url: `/${locale}/changelog`,
        },
    };
}

export default async function Changelog() {
    const [t, entries] = await Promise.all([
        getTranslations("Changelog"),
        getChangelog(),
    ]);

    return (
        <PageShell className="flex flex-col gap-8">
            <PageTitle variant="hero" title={t("title")} description={t("subtitle")} />

            {entries.length === 0 ? (
                <div className="bg-white dark:bg-neutral-800 rounded-xl shadow-md p-6 sm:p-8 text-center text-neutral-600 dark:text-neutral-400">
                    {t("empty")}
                </div>
            ) : (
                <ChangelogList entries={entries} />
            )}

            <section className="flex flex-col items-center gap-3 text-center">
                <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-xl">
                    {t("footnote")}
                </p>
                <a
                    href={`https://github.com/${CHANGELOG_REPO}/commits`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white dark:bg-neutral-800 shadow-md text-neutral-700 dark:text-neutral-200 hover:text-primary-700 dark:hover:text-primary-400 hover:shadow-lg transition-all"
                >
                    <GithubMark className="w-5 h-5 text-neutral-900 dark:text-white" />
                    {t("viewAll")}
                </a>
            </section>
        </PageShell>
    );
}
