import { useState } from "react";
import { useTranslations } from "use-intl";
import { AlertTriangle, Loader2, Plus, X } from "lucide-react";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import AtlasImg from "./atlas-img";
import JpBadge from "./jp-badge";
import { CLASS_LABEL, FRONT_SLOTS, type SlotConfig, type SlotState } from "./planner-model";
import type { RawEquip, RawServant } from "./_atlas/types";
import type { UnitSpec } from "./_engine/types";

const FIELD = cn(PUBLIC_INPUT, "w-full px-2 py-1");

function NumSelect({ label, value, min, max, onChange, zeroLabel }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; zeroLabel?: string }) {
    return (
        <label className="flex flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300">
            {label}
            <select value={value} onChange={(e) => onChange(Number(e.target.value))} className={FIELD}>
                {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((v) => (
                    <option key={v} value={v}>
                        {v === 0 && zeroLabel ? zeroLabel : v}
                    </option>
                ))}
            </select>
        </label>
    );
}

function NumInput({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
    return (
        <label className="flex flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300">
            {label}
            <input
                type="number"
                inputMode="numeric"
                value={value}
                min={min}
                max={max}
                onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) onChange(Math.min(Math.max(Math.round(v), min), max));
                }}
                className={FIELD}
            />
        </label>
    );
}

/**
 * 附加技能收進折疊：三格常駐的話手機上一位從者佔一個半螢幕。
 * 掛載時有開任何一項就預設展開；之後由使用者自己開關 —— 不能把 open 直接綁在數值上，
 * 否則把最後一項改回「未開」的瞬間整塊會在手上收起來。
 */
function AppendSkills({ cfg, set }: { cfg: SlotConfig; set: (patch: Partial<SlotConfig>) => void }) {
    const t = useTranslations("FgoPlanner");
    const on = [cfg.appendNp, cfg.appendAntiClass, cfg.appendCd].filter((v) => v > 0).length;
    const [open, setOpen] = useState(on > 0);
    return (
        <details className="text-xs" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary className="cursor-pointer text-neutral-600 dark:text-neutral-300">
                {t("appendSkills")}
                {on > 0 && ` (${on})`}
            </summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
                <NumSelect label={t("appendNp")} value={cfg.appendNp} min={0} max={10} zeroLabel={t("off")} onChange={(appendNp) => set({ appendNp })} />
                <NumSelect label={t("appendAntiClass")} value={cfg.appendAntiClass} min={0} max={10} zeroLabel={t("off")} onChange={(appendAntiClass) => set({ appendAntiClass })} />
                <NumSelect label={t("appendCd")} value={cfg.appendCd} min={0} max={10} zeroLabel={t("off")} onChange={(appendCd) => set({ appendCd })} />
            </div>
        </details>
    );
}

export default function PartySlot({
    index,
    slot,
    servant,
    equip,
    unit,
    tag,
    servantFailed,
    equipFailed,
    onRetry,
    onPickServant,
    onPickCe,
    onChange,
    onClear,
}: {
    index: number;
    slot: SlotState | null;
    servant?: RawServant;
    equip?: RawEquip;
    unit: UnitSpec | null;
    /** 隊伍裡有同名從者時的 `#格子號`（見 planner-model `duplicateTags`） */
    tag?: string | null;
    servantFailed: boolean;
    equipFailed: boolean;
    onRetry: () => void;
    onPickServant: () => void;
    onPickCe: () => void;
    onChange: (cfg: SlotConfig) => void;
    onClear: () => void;
}) {
    const t = useTranslations("FgoPlanner");
    const slotLabel = index < FRONT_SLOTS ? t("slot", { n: index + 1 }) : t("slotBack", { n: index - FRONT_SLOTS + 1 });
    const card = "flex flex-col gap-3 rounded-lg bg-white p-4 shadow-lg dark:bg-neutral-800";

    if (!slot) {
        return (
            <button
                type="button"
                onClick={onPickServant}
                className={cn(card, "min-h-32 items-center justify-center text-neutral-500 dark:text-neutral-400 transition-colors hover:text-primary-700 dark:hover:text-primary-400")}
            >
                <Plus size={28} />
                <span className="text-sm">{t("pickServant")}</span>
                <span className="text-xs">{slotLabel}</span>
            </button>
        );
    }

    if (!servant && servantFailed) {
        const action = "rounded border border-neutral-300 px-3 py-1.5 dark:border-neutral-600";
        return (
            <section role="alert" aria-label={slotLabel} className={cn(card, "min-h-32 items-center justify-center text-sm")}>
                <p className="text-red-600 dark:text-red-400">{t("servantFailed")}</p>
                <div className="flex flex-wrap justify-center gap-2">
                    <button type="button" onClick={onRetry} className={action}>{t("retry")}</button>
                    <button type="button" onClick={onPickServant} className={action}>{t("change")}</button>
                    <button type="button" onClick={onClear} className={action}>{t("remove")}</button>
                </div>
            </section>
        );
    }

    if (!servant) {
        return (
            <div className={cn(card, "min-h-32 items-center justify-center")}>
                <Loader2 className="animate-spin text-primary-700 dark:text-primary-400" aria-label={t("loading")} />
            </div>
        );
    }

    const cfg = slot.cfg;
    const set = (patch: Partial<SlotConfig>) => onChange({ ...cfg, ...patch });
    const face = unit?.face;

    return (
        <section className={card} aria-label={slotLabel}>
            <div className="flex items-start gap-3">
                <button type="button" onClick={onPickServant} title={t("change")} className="shrink-0">
                    <AtlasImg src={face} alt={servant.name} size={56} />
                </button>
                <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 font-semibold">
                        <span className="truncate">{servant.name}</span>
                        {tag && <span className="shrink-0 rounded bg-neutral-100 px-1 text-xs font-normal tabular-nums text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300">{tag}</span>}
                        {servant.region === "JP" && <JpBadge />}
                    </p>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">
                        {CLASS_LABEL[servant.className] ?? servant.className} · {"★".repeat(servant.rarity)}
                    </p>
                    {unit && <p className="text-xs text-neutral-500 dark:text-neutral-400">ATK {unit.atk.toLocaleString("en-US")}</p>}
                </div>
                <button type="button" onClick={onClear} aria-label={t("remove")} className="rounded p-1 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                    <X size={16} />
                </button>
            </div>

            {unit?.notes.includes("transform") && (
                <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                    <AlertTriangle size={14} className="shrink-0" />
                    {t("transformNote")}
                </p>
            )}

            <div className="grid grid-cols-3 gap-2">
                <NumInput label={t("level")} value={cfg.level || servant.lvMax} min={1} max={120} onChange={(level) => set({ level })} />
                <NumSelect label={t("npLevel")} value={cfg.npLevel} min={1} max={5} onChange={(npLevel) => set({ npLevel })} />
                <NumInput label={t("fou")} value={cfg.fou} min={0} max={2000} onChange={(fou) => set({ fou })} />
                {[0, 1, 2].map((k) => (
                    <NumSelect
                        key={k}
                        label={t("skill", { n: k + 1 })}
                        value={cfg.skillLevels[k]}
                        min={1}
                        max={10}
                        onChange={(v) => {
                            const skillLevels = [...cfg.skillLevels] as SlotConfig["skillLevels"];
                            skillLevels[k] = v;
                            set({ skillLevels });
                        }}
                    />
                ))}
            </div>
            <AppendSkills cfg={cfg} set={set} />

            <div className="flex flex-col gap-2 border-t border-neutral-200 pt-3 dark:border-neutral-700">
                <span className="text-xs text-neutral-600 dark:text-neutral-300">{t("ce")}</span>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={onPickCe} className="flex min-w-0 flex-1 items-center gap-2 rounded border border-neutral-300 p-1.5 text-left text-sm hover:bg-neutral-50 dark:border-neutral-600 dark:hover:bg-neutral-700">
                        {cfg.ceId !== null && equip ? (
                            <>
                                <AtlasImg src={equip.extraAssets?.faces?.equip?.[String(equip.id)]} size={32} />
                                <span className="truncate">{equip.name}</span>
                                {equip.region === "JP" && <JpBadge />}
                            </>
                        ) : equipFailed ? (
                            <span>{t("change")}</span>
                        ) : cfg.ceId !== null ? (
                            <Loader2 size={16} className="animate-spin" aria-label={t("loading")} />
                        ) : (
                            <span className="text-neutral-500 dark:text-neutral-400">{t("pickCe")}</span>
                        )}
                    </button>
                    {cfg.ceId !== null && (
                        <button type="button" onClick={() => set({ ceId: null })} aria-label={t("remove")} className="rounded p-1 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                            <X size={16} />
                        </button>
                    )}
                </div>
                {!equip && equipFailed && (
                    <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                        {t("ceFailed")}{" "}
                        <button type="button" onClick={onRetry} className="underline">{t("retry")}</button>
                    </p>
                )}
                {cfg.ceId !== null && (
                    <div className="grid grid-cols-2 items-end gap-2">
                        <NumInput label={t("ceLevel")} value={cfg.ceLevel || (equip?.lvMax ?? 100)} min={1} max={equip?.lvMax ?? 100} onChange={(ceLevel) => set({ ceLevel })} />
                        <label className="flex items-center gap-1.5 pb-1.5 text-sm">
                            <input type="checkbox" checked={cfg.ceMlb} onChange={(e) => set({ ceMlb: e.target.checked })} />
                            {t("mlb")}
                        </label>
                    </div>
                )}
            </div>

            <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={cfg.support} onChange={(e) => set({ support: e.target.checked })} />
                {t("support")}
            </label>
        </section>
    );
}
