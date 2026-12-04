"use client";

import { useLocale } from "next-intl";
import { plainSpaces } from "@/libs/intl-spaces";

interface Props {
    datetimeString: string;
    /** full = 日期＋時分秒（列表卡片）；date = 只到日（首頁最新文章等空間吃緊處） */
    variant?: "full" | "date";
    className?: string;
}

export default function ShowClientTime({ datetimeString, variant = "full", className }: Props) {
    const locale = useLocale();

    // 固定 timeZone 讓 server/client 格式一致，locale 跟隨當前語系；
    // 空白字元另外正規化：Node 與瀏覽器的 ICU 版本不同，日期與時間之間的空白不一樣（見 plainSpaces）
    const formatted = plainSpaces(new Intl.DateTimeFormat(locale, {
        year: "numeric", month: "2-digit", day: "2-digit",
        ...(variant === "full"
            ? { hour: "2-digit" as const, minute: "2-digit" as const, second: "2-digit" as const }
            : {}),
        timeZone: "Asia/Taipei",
    }).format(new Date(datetimeString)));

    return <span className={className ?? "text-neutral-500 dark:text-neutral-400 italic"}>{formatted}</span>;
}
