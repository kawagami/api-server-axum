"use client";

import { useLocale } from "next-intl";
import { formatSiteDate } from "@/libs/public-datetime";

interface Props {
    datetimeString: string;
    /** full = 日期＋時分秒（列表卡片）；date = 只到日（首頁最新文章等空間吃緊處） */
    variant?: "full" | "date";
    className?: string;
}

export default function ShowClientTime({ datetimeString, variant = "full", className }: Props) {
    const locale = useLocale();

    // SSR 與 hydrate 各算一次，靠 formatSiteDate 的固定時區＋空白正規化保持一致
    const formatted = formatSiteDate(datetimeString, locale, {
        year: "numeric", month: "2-digit", day: "2-digit",
        ...(variant === "full"
            ? { hour: "2-digit" as const, minute: "2-digit" as const, second: "2-digit" as const }
            : {}),
    });

    return <span className={className ?? "text-neutral-500 dark:text-neutral-400 italic"}>{formatted}</span>;
}
