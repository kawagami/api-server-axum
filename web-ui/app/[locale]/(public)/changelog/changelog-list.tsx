import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { Sparkles, Bug, Zap, Wrench, ShieldCheck, ExternalLink, type LucideIcon } from "lucide-react";
import { groupByDay, type ChangelogEntry, type ChangelogType } from "@/libs/changelog";

const TYPE_ICON: Record<ChangelogType, LucideIcon> = {
    feat: Sparkles,
    fix: Bug,
    perf: Zap,
    refactor: Wrench,
    security: ShieldCheck,
};

/** 先列這麼多筆，其餘按了才展開（全部列出在手機上有 12 個螢幕高） */
const INITIAL = 10;

/** 按鈕展開後就消失，焦點接到第一筆新出現的，鍵盤才不會從頁首重來 */
const focusRevealed = (el: HTMLAnchorElement | null) => el?.focus({ preventScroll: true });

export default function ChangelogList({ entries }: { entries: ChangelogEntry[] }) {
    const t = useTranslations("Changelog");
    const locale = useLocale();
    const [expanded, setExpanded] = useState(false);
    const hidden = expanded ? 0 : Math.max(entries.length - INITIAL, 0);
    const firstRevealed = expanded ? entries[INITIAL] : undefined;

    // commit 時間用 UTC 分組（與 groupByDay 切的 ISO 前 10 碼一致），顯示也用 UTC，
    // 否則標題日期會跟著訪客時區跑，與分組差一天。
    const dayFormat = new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
    });
    const groups = groupByDay(expanded ? entries : entries.slice(0, INITIAL));

    return (
        <div className="flex flex-col gap-6">
            {groups.map(({ day, items }) => (
                <section key={day} className="flex flex-col gap-3">
                    <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
                        {dayFormat.format(new Date(`${day}T00:00:00Z`))}
                    </h2>
                    <ul className="flex flex-col gap-2">
                        {items.map((entry) => {
                            const Icon = TYPE_ICON[entry.type];
                            return (
                                <li
                                    key={entry.sha}
                                    className="bg-white dark:bg-neutral-800 rounded-xl shadow-md p-4 flex flex-wrap items-start gap-3"
                                >
                                    <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-primary-100 text-primary-700 dark:bg-primary-900/60 dark:text-primary-300 shrink-0">
                                        <Icon className="w-3.5 h-3.5" />
                                        {t(`types.${entry.type}`)}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        {/* commit 訊息一律是中文：標 lang，英日文頁的螢幕閱讀器才不會用英文／日文語音唸 */}
                                        <p lang="zh-TW" className="text-neutral-800 dark:text-neutral-100 wrap-break-word">
                                            {entry.breaking && (
                                                <span className="mr-1 font-semibold text-red-600 dark:text-red-400">
                                                    {t("breaking")}
                                                </span>
                                            )}
                                            {entry.subject}
                                        </p>
                                        {entry.scope && (
                                            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                                                {entry.scope}
                                            </p>
                                        )}
                                    </div>
                                    <a
                                        ref={entry === firstRevealed ? focusRevealed : undefined}
                                        href={entry.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 py-1.5 text-xs font-mono text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400 transition-colors shrink-0"
                                    >
                                        {entry.sha}
                                        <ExternalLink className="w-3 h-3" />
                                    </a>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
            {hidden > 0 && (
                <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="self-center px-4 py-2 rounded-lg border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 text-sm text-neutral-700 dark:text-neutral-200 hover:text-primary-700 dark:hover:text-primary-400 transition-colors"
                >
                    {t("showMore", { count: hidden })}
                </button>
            )}
        </div>
    );
}
