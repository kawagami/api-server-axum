import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import NightWatch from "./NightWatch";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("NightWatch");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/night-watch") };
}

export default function NightWatchPage() {
    return <NightWatch />;
}
