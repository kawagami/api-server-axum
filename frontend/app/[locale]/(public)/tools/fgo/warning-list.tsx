"use client";

import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import type { BattleWarning } from "./_engine/types";

/** 這些警告前面冠上角色名；npNotReady / npCancelled 的訊息本身已帶名字 */
const UNIT_PREFIX = new Set<BattleWarning["code"]>(["unsupportedFunc", "unsupportedBuff", "unsupportedTarget", "chance", "skillOnCooldown", "triggerMissing"]);

/** 引擎警告（代碼 + 參數）→ 翻譯後的清單。重複的只顯示一次 */
export default function WarningList({ warnings, partyName }: { warnings: readonly BattleWarning[]; partyName: (partyIdx: number) => string }) {
    const t = useTranslations("FgoPlanner");
    const list = dedupe(warnings);
    if (list.length === 0) return null;

    const text = (w: BattleWarning): string => {
        switch (w.code) {
            case "unsupportedFunc":
                return t("warn.unsupportedFunc", { type: w.funcType });
            case "unsupportedBuff":
                return t("warn.unsupportedBuff", { type: w.buffType });
            case "unsupportedTarget":
                return t("warn.unsupportedTarget", { type: w.targetType });
            case "chance":
                return t("warn.chance", { type: w.funcType, rate: Math.round(w.rate / 10) });
            case "skillOnCooldown":
                return t("warn.skillOnCooldown");
            case "npNotReady":
                return t("warn.npNotReady", { name: partyName(w.unit) });
            case "npCancelled":
                return t("warn.npCancelled", { name: partyName(w.unit) });
            case "triggerMissing":
                return t("warn.triggerMissing", { type: w.buffType });
            case "notOnField":
                return t("warn.notOnField", { name: partyName(w.unit) });
            case "swapInvalid":
                return t("warn.swapInvalid");
            case "swapBlocked":
                return t("warn.swapBlocked", { name: partyName(w.unit) });
            case "npBlocked":
                return t("warn.npBlocked", { name: partyName(w.unit) });
        }
    };
    const withUnit = (w: BattleWarning) =>
        UNIT_PREFIX.has(w.code) && "unit" in w && w.unit !== undefined ? t("warnWithUnit", { name: partyName(w.unit), message: text(w) }) : text(w);

    return (
        <ul className="flex flex-col gap-1 rounded bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
            {list.map((w, i) => (
                <li key={i} className="flex items-start gap-1">
                    <AlertTriangle size={14} className="mt-px shrink-0" />
                    <span>{withUnit(w)}</span>
                </li>
            ))}
        </ul>
    );
}

function dedupe(list: readonly BattleWarning[]): BattleWarning[] {
    const seen = new Set<string>();
    return list.filter((w) => {
        const k = JSON.stringify(w);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });
}
