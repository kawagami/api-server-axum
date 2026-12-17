import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import SudokuGame from "./SudokuGame";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Sudoku");
    return { title: t("title"), description: t("description") };
}

export default function SudokuPage() {
    return <SudokuGame />;
}
