import { useState } from "react";
import { useTranslations } from "use-intl";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { Issue } from "./engine";

const VISIBLE = 12;

/**
 * 班表的問題清單：**講到哪一天、哪一班、哪個人**，不能只說「排班失敗」——
 * 使用者要能照著這份清單決定是加人、改每班人數還是自己調格子。
 * 人力不足排在最前面（那是加人或改設定才解得掉的），個人的違反在後面。
 */
export default function RosterIssues({
    issues,
    emptyCount,
    names,
    dateLabel,
    shiftLabel,
}: {
    issues: Issue[];
    /** 還沒排的格子數；有空格時只報得出部分問題 */
    emptyCount: number;
    names: string[];
    dateLabel: (day: number) => string;
    /** 班別序號（0-based）→ 名稱 */
    shiftLabel: (index: number) => string;
}) {
    const t = useTranslations("Roster");
    const [expanded, setExpanded] = useState(false);

    const message = (issue: Issue) => {
        switch (issue.kind) {
            case "short":
                return t("issueShort", {
                    date: dateLabel(issue.day),
                    shift: shiftLabel(issue.shift),
                    missing: issue.need - issue.have,
                    need: issue.need,
                    have: issue.have,
                });
            case "denied":
                return t("issueDenied", { name: names[issue.person], date: dateLabel(issue.day), shift: shiftLabel(issue.shift) });
            case "transition":
                return t("issueTransition", {
                    name: names[issue.person],
                    date: dateLabel(issue.day),
                    from: shiftLabel(issue.from),
                    to: shiftLabel(issue.to),
                });
            case "streak":
                if (issue.carried) {
                    return t("issueStreakCarried", {
                        name: names[issue.person],
                        date: dateLabel(issue.day + issue.length - issue.carried - 1),
                        length: issue.length,
                        carried: issue.carried,
                    });
                }
                return t("issueStreak", { name: names[issue.person], date: dateLabel(issue.day), length: issue.length });
            case "offCount":
                return t("issueOffCount", { name: names[issue.person], actual: issue.actual, target: issue.target });
        }
    };

    if (!issues.length) {
        if (emptyCount > 0) return <p className="text-base text-neutral-600 dark:text-neutral-300">{t("emptyCells", { count: emptyCount })}</p>;
        return (
            <p className="flex items-center gap-2 text-base font-medium text-green-700 dark:text-green-400">
                <CheckCircle2 size={20} /> {t("allGood")}
            </p>
        );
    }

    const shown = expanded ? issues : issues.slice(0, VISIBLE);

    return (
        <div
            role="status"
            // 橘＝警示語意（ARCHITECTURE「語意色保留」）：班表還在，只是有地方不合規則
            className="rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20 p-4 text-base text-orange-700 dark:text-orange-300"
        >
            <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle size={20} /> {t("issuesHeading", { count: issues.length })}
            </p>
            {emptyCount > 0 && <p className="mt-1 text-sm">{t("emptyCells", { count: emptyCount })}</p>}
            <ul className="mt-2 list-disc list-inside space-y-1">
                {shown.map((issue, i) => (
                    <li key={i}>{message(issue)}</li>
                ))}
            </ul>
            {issues.length > VISIBLE && (
                <button
                    type="button"
                    onClick={() => setExpanded(v => !v)}
                    className="mt-2 text-sm font-semibold underline hover:text-orange-900 dark:hover:text-orange-100 transition-colors"
                >
                    {expanded ? t("issuesLess") : t("issuesMore", { count: issues.length - VISIBLE })}
                </button>
            )}
            <p className="mt-3 text-sm">{t("issuesHint")}</p>
        </div>
    );
}
