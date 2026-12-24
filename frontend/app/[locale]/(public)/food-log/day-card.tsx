"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Loader2, NotebookPen } from "lucide-react";
import { cn } from "@/libs/cn";
import { PublicPendingButton } from "@/components/pending-button";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import type { FoodLogDay, FoodLogEntry } from "@/types";
import { MEALS, formatAmount, isPendingEntry } from "./model";
import { Stars } from "./rating";
import { dateWithWeekday } from "@/libs/intl-spaces";

interface Props {
    className: string;
    day: FoodLogDay;
    onEdit: (entry: FoodLogEntry) => void;
    onSaveNote: (note: string) => Promise<boolean>;
}

/** 時間軸的一天：依餐別分組列出品項（點一筆開編輯），底部是當天備註 */
export default function DayCard({ className, day, onEdit, onSaveNote }: Props) {
    const t = useTranslations("FoodLog");
    const locale = useLocale();
    // 正午 +08:00：日期字串本身沒有時區，取當天中間避免任何時區換算跨日。
    // 日期與星期分開格式化：一起格式化時 server 與瀏覽器的 ICU 輸出不同（有沒有空白），會 hydration 失敗
    const heading = dateWithWeekday(locale, new Date(`${day.date}T12:00:00+08:00`), { month: "long", day: "numeric" });

    return (
        <article className={cn(className, "p-4 flex flex-col gap-3")}>
            <header className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{heading}</h3>
                <span className="text-sm text-neutral-500 dark:text-neutral-400 tabular-nums">
                    {t("dayTotal")} <span className="font-semibold text-neutral-800 dark:text-neutral-100">{formatAmount(day.total, locale)}</span>
                </span>
            </header>

            {MEALS.map(meal => {
                const entries = day.entries.filter(e => e.meal === meal);
                if (entries.length === 0) return null;
                return (
                    <div key={meal} className="flex flex-col gap-1">
                        <h4 className="text-xs font-semibold text-primary-700 dark:text-primary-400">{t(`meals.${meal}`)}</h4>
                        <ul className="flex flex-col">
                            {entries.map(e => (
                                <li key={e.id}>
                                    <EntryRow entry={e} onClick={() => onEdit(e)} />
                                </li>
                            ))}
                        </ul>
                    </div>
                );
            })}

            <DayNote note={day.note} onSave={onSaveNote} />
        </article>
    );
}

function EntryRow({ entry, onClick }: { entry: FoodLogEntry; onClick: () => void }) {
    const t = useTranslations("FoodLog");
    const locale = useLocale();
    // 樂觀更新的暫存筆：還沒有真正的 id，不能編輯；淡化 + 轉圈表示送出中
    const pending = isPendingEntry(entry);
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={pending}
            aria-busy={pending || undefined}
            aria-label={t("editEntryOf", { item: entry.item })}
            className="w-full flex items-start justify-between gap-3 text-left rounded-sm px-2 py-1.5 -mx-2 hover:bg-neutral-100 dark:hover:bg-neutral-700/50 disabled:opacity-60 disabled:hover:bg-transparent transition-colors"
        >
            <span className="flex flex-col min-w-0">
                <span className="text-sm">
                    {entry.item}
                    {entry.quantity > 1 && <span className="text-neutral-500 dark:text-neutral-400"> ×{entry.quantity}</span>}
                    {entry.rating !== null && <Stars value={entry.rating} className="ml-2" />}
                </span>
                {(entry.store || entry.meal_label) && (
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                        {[entry.store, entry.meal_label].filter(Boolean).join(" · ")}
                    </span>
                )}
                {entry.note && (
                    <span className="text-xs text-neutral-600 dark:text-neutral-300 whitespace-pre-line mt-0.5">{entry.note}</span>
                )}
            </span>
            <span className="flex items-center gap-1.5 text-sm tabular-nums shrink-0 text-neutral-700 dark:text-neutral-200">
                {pending && <Loader2 size={12} className="animate-spin text-neutral-400" aria-hidden />}
                {entry.amount === null ? t("noAmount") : formatAmount(entry.amount, locale)}
            </span>
        </button>
    );
}

/** 當天備註（跑步、換牙刷…）：就地編輯，清空即刪除 */
function DayNote({ note, onSave }: { note: string | null; onSave: (note: string) => Promise<boolean> }) {
    const t = useTranslations("FoodLog");
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(note ?? "");
    const [saving, setSaving] = useState(false);

    async function save() {
        setSaving(true);
        try {
            if (await onSave(draft)) setEditing(false);
        } finally {
            setSaving(false);
        }
    }

    if (!editing) {
        return (
            <button
                type="button"
                onClick={() => { setDraft(note ?? ""); setEditing(true); }}
                className="flex items-start gap-2 text-left text-sm text-neutral-500 dark:text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400 border-t border-neutral-200 dark:border-neutral-700 pt-2 transition-colors"
            >
                <NotebookPen size={14} className="mt-0.5 shrink-0" aria-hidden />
                {note ? (
                    <span className="whitespace-pre-line text-neutral-700 dark:text-neutral-200">{note}</span>
                ) : (
                    <span>{t("addDayNote")}</span>
                )}
            </button>
        );
    }

    return (
        <div className="flex flex-col gap-2 border-t border-neutral-200 dark:border-neutral-700 pt-2">
            <textarea
                value={draft}
                onChange={e => setDraft(e.target.value)}
                rows={2}
                autoFocus
                placeholder={t("dayNotePlaceholder")}
                aria-label={t("dayNote")}
                className={cn(PUBLIC_INPUT, "w-full")}
            />
            <div className="flex justify-end gap-2">
                <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="px-3 py-1.5 text-sm rounded-sm border border-neutral-300 dark:border-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-700"
                >
                    {t("cancel")}
                </button>
                <PublicPendingButton
                    onClick={save}
                    pending={saving}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-sm bg-primary-700 text-white hover:bg-primary-800"
                >
                    {t("save")}
                </PublicPendingButton>
            </div>
        </div>
    );
}
