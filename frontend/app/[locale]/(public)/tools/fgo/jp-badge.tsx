"use client";

import { useTranslations } from "next-intl";

/** 台服還沒實裝、資料取自日服的從者 / 禮裝 */
export default function JpBadge() {
    const t = useTranslations("FgoPlanner");
    return (
        <span title={t("jpOnlyHint")} className="shrink-0 rounded border border-primary-300 px-1 text-[10px] leading-4 text-primary-700 dark:border-primary-700 dark:text-primary-300">
            {t("jpOnly")}
        </span>
    );
}
