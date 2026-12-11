"use client";

import { useTranslations } from "next-intl";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { RosterStats } from "@/libs/roster";
import ScrollFade from "@/components/scroll-fade";

/**
 * 每人班數與最長連續上班天數，加一行「每天每班都有人 / 有 N 天班別 0 人」。
 *
 * 這一區是**缺陷的自我檢查介面**：舊版排班的人力洞與工時偏誤都存在，但畫面上
 * 完全看不出來，使用者只能一格一格數。手動改班之後這裡即時重算（純函式，不打 API）。
 */
export default function RosterStatsPanel({ stats }: { stats: RosterStats }) {
    const t = useTranslations("Roster");
    const gaps = stats.gapDays;

    return (
        <section className="bg-white dark:bg-neutral-800 shadow-lg rounded-lg p-4 sm:p-6">
            <h2 className="mb-4 text-lg font-semibold text-neutral-800 dark:text-neutral-100">{t("statsHeading")}</h2>

            <p
                className={`flex items-center gap-2 text-sm mb-4 ${gaps ? "text-orange-700 dark:text-orange-400" : "text-neutral-600 dark:text-neutral-300"}`}
            >
                {gaps ? <AlertTriangle size={16} className="shrink-0" /> : <CheckCircle2 size={16} className="shrink-0" />}
                {gaps ? t("statsGapDays", { count: gaps }) : t("statsNoGap")}
            </p>

            {/* 手機上欄距收窄，六欄塞得進 375px 寬；人名很長還是會超出，交給 ScrollFade 提示 */}
            <ScrollFade>
                <table className="w-full text-sm text-left border-collapse">
                    <caption className="sr-only">{t("statsHeading")}</caption>
                    <thead>
                        <tr className="text-neutral-500 dark:text-neutral-400">
                            <th scope="col" className="py-2 pr-2 sm:pr-4 font-semibold whitespace-nowrap">{t("statsPerson")}</th>
                            {[t("statsWork"), t("statsMorning"), t("statsNight"), t("statsOff"), t("statsMaxStreak")].map(label => (
                                <th key={label} scope="col" className="py-2 px-1.5 sm:px-3 font-semibold text-right whitespace-nowrap">{label}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {stats.perPerson.map(person => (
                            <tr key={person.name} className="border-t border-neutral-200 dark:border-neutral-700">
                                <th scope="row" className="py-2 pr-2 sm:pr-4 font-medium text-left whitespace-nowrap">{person.name}</th>
                                {[person.work, person.morning, person.night, person.off, person.maxStreak].map((value, i) => (
                                    <td key={i} className="py-2 px-1.5 sm:px-3 text-right font-mono">{value}</td>
                                ))}
                            </tr>
                        ))}
                    </tbody>
                </table>
            </ScrollFade>
        </section>
    );
}
