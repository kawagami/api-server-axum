import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { localeAlternates } from "@/libs/seo";
import SudokuGame from "./SudokuGame";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("Sudoku");
    return { title: t("title"), description: t("description"), alternates: localeAlternates(locale, "/games/sudoku") };
}

export default function SudokuPage() {
    return <SudokuGame />;
}
