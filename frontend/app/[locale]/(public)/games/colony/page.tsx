import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import ColonyGame from "./ColonyGame";

export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("Colony");
    return {
        title: t("title"),
        description: t("description"),
        // P0 只開網址自己測，還沒放進遊戲大廳與 sitemap；P1 上線時拿掉
        robots: { index: false, follow: false },
    };
}

export default function ColonyPage() {
    return <ColonyGame />;
}
