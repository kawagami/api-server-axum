import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import ChessGame from "./ChessGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Chess");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/chess") };
}

export default function ChessPage() {
    return <ChessGame />;
}
