import { getTranslations } from "@/i18n/messages";
import type { Metadata } from "@/types";
import { localeAlternates } from "@/libs/seo";
import SalaryThief from "./SalaryThief";
import cover from "./cover.webp";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
    const { locale } = await params;
    const t = await getTranslations("SalaryThief");
    return {
        title: t("title"),
        description: t("description"),
        alternates: localeAlternates(locale, "/games/salary-thief"),
        // 挑戰連結會貼到聊天室，預覽要看得出是什麼遊戲
        openGraph: {
            images: [cover],
            type: "website",
            title: t("shareTitle"),
            description: t("description"),
            url: `/${locale}/games/salary-thief`,
        },
    };
}

export default function SalaryThiefPage() {
    return <SalaryThief />;
}
