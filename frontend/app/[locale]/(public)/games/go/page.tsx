import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { localeAlternates } from "@/libs/seo";
import GoGame from "./GoGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Go");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/go") };
}

export default function GoPage() {
    return <GoGame />;
}
