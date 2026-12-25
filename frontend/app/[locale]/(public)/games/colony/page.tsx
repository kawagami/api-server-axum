import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { localeAlternates } from "@/libs/seo";
import ColonyGame from "./ColonyGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Colony");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/colony") };
}

export default function ColonyPage() {
    return <ColonyGame />;
}
