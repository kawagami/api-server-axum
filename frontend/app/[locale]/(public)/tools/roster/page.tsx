import { getTranslations } from "@/i18n/messages";
import PageShell from "@/components/page-shell";
import PageTitle from "@/components/page-title";
import RosterClient from "./roster-client";

// metadata 在同目錄的 layout.tsx
export default async function RosterPage() {
    const t = await getTranslations("Roster");
    return (
        <PageShell width="table" className="flex flex-col gap-6">
            <PageTitle title={t("title")} description={t("intro")} />
            <RosterClient />
        </PageShell>
    );
}
