import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { localeAlternates } from "@/libs/seo";
import GomokuGame from "./GomokuGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Gomoku");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/gomoku") };
}

export default function GomokuPage() {
    return <GomokuGame />;
}
