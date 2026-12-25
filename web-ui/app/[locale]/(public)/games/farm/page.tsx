import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import FarmGame from "./FarmGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Farm");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/farm") };
}

export default function FarmPage() {
    return <FarmGame />;
}
