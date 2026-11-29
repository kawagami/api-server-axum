"use client";

import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import { cn } from "@/libs/cn";
import { FIELDS } from "./planner-model";

const KNOWN = new Set<number>(FIELDS.map((f) => f.id));

/**
 * 場地與關卡特性。已知場地用晶片切換；匯入關卡帶進來的其他特性（活動關卡旗標等）只顯示數量、可一鍵清掉 ——
 * 活動限定禮裝的加成靠這些旗標判斷，手動模式下不會有。
 */
export default function FieldPicker({ field, onChange }: { field: number[]; onChange: (field: number[]) => void }) {
    const t = useTranslations("FgoPlanner");
    const others = field.filter((id) => !KNOWN.has(id));
    const toggle = (id: number) => onChange(field.includes(id) ? field.filter((x) => x !== id) : [...field, id]);

    return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="mr-1 text-neutral-600 dark:text-neutral-300" title={t("fieldHint")}>
                {t("field")}
            </span>
            {FIELDS.map((f) => {
                const on = field.includes(f.id);
                return (
                    <button
                        key={f.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggle(f.id)}
                        className={cn(
                            "rounded-full border px-2.5 py-0.5 transition-colors",
                            on
                                ? "border-primary-600 bg-primary-600 text-white"
                                : "border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700",
                        )}
                    >
                        {t(`fieldName.${f.key}`)}
                    </button>
                );
            })}
            {others.length > 0 && (
                <span className="flex items-center gap-1 rounded-full bg-neutral-100 py-0.5 pl-2.5 pr-1 text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300">
                    {t("fieldOther", { count: others.length })}
                    <button type="button" aria-label={t("remove")} onClick={() => onChange(field.filter((id) => KNOWN.has(id)))} className="hover:text-red-600">
                        <X size={12} />
                    </button>
                </span>
            )}
        </div>
    );
}
