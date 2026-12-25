import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { localeAlternates } from "@/libs/seo";
import WesternChessGame from "./WesternChessGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("WesternChess");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/western-chess") };
}

export default function WesternChessPage() {
    return <WesternChessGame />;
}
