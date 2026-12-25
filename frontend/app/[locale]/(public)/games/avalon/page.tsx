import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { localeAlternates } from "@/libs/seo";
import AvalonGame from "./AvalonGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Avalon");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/avalon") };
}

export default function AvalonPage() {
    return <AvalonGame />;
}
