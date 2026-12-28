import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import BanqiGame from "./BanqiGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Banqi");
    return { title: t("metaTitle"), description: t("description"), alternates: localeAlternates(locale, "/games/banqi") };
}

export default function BanqiPage() {
    return <BanqiGame />;
}
