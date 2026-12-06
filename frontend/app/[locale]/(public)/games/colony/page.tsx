import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import ColonyGame from "./ColonyGame";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Colony");
    return { title: t("title"), description: t("description") };
}

export default function ColonyPage() {
    return <ColonyGame />;
}
