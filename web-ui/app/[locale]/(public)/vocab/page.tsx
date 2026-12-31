import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import VocabClient from "./vocab-client";
import PageShell from "@/components/page-shell";
import { loadVocabPage } from "./load";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Vocab");
    return { title: t("metaTitle"), description: t("metaDescription"), alternates: localeAlternates(locale, "/vocab") };
}

export default async function VocabPage() {
    const { isMember, me, mistakes, leaderboard, daily } = await loadVocabPage("en");

    return (
        <PageShell width="form">
            <VocabClient isMember={isMember} initialMe={me} initialMistakes={mistakes}
                initialLeaderboard={leaderboard} initialDaily={daily} />
        </PageShell>
    );
}
