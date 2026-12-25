import type { Metadata } from "@/types";
import { getTranslations } from "@/i18n/messages";
import PageShell from "@/components/page-shell";
import { localeAlternates } from "@/libs/seo";
import SharedView from "./shared-view";

/** 內容全在網址的 `#` 後面（伺服器看不到），頁面本身是空殼：不讓搜尋引擎收 */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations({ locale, namespace: "Roster" });
    return {
        title: t("viewTitle"),
        robots: { index: false, follow: false },
        alternates: localeAlternates(locale, "/tools/roster/view"),
    };
}

export default function SharedRosterPage() {
    return (
        <PageShell width="table" className="flex flex-col gap-6">
            <SharedView />
        </PageShell>
    );
}
