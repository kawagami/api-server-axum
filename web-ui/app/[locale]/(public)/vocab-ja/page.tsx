import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import VocabClient from "../vocab/vocab-client";
import PageShell from "@/components/page-shell";
import { loadVocabPage } from "../vocab/load";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Vocab");
    return { title: t("metaTitleJa"), description: t("metaDescriptionJa"), alternates: localeAlternates(locale, "/vocab-ja") };
}

export default async function VocabJaPage() {
    const t = await getTranslations("Vocab");
    const { isMember, me, mistakes, leaderboard, daily } = await loadVocabPage("ja");

    return (
        <PageShell width="form" className="flex flex-col gap-6">
            <VocabClient isMember={isMember} initialMe={me} initialMistakes={mistakes}
                initialLeaderboard={leaderboard} initialDaily={daily} language="ja" />
            {/* JMdict 為 CC BY-SA 授權,出處標註是硬需求 */}
            <p className="text-xs text-neutral-500 dark:text-neutral-400 text-center">
                {t("jmdictAttribution")}
            </p>
        </PageShell>
    );
}
