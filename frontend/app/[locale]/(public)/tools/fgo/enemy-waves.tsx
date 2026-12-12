"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronDown, Plus, X } from "lucide-react";
import { cn } from "@/libs/cn";
import AtlasImg from "./atlas-img";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import {
    ATTRIBUTES,
    CLASS_LABEL,
    COMMON_TRAITS,
    defaultEnemy,
    ENEMY_CLASSES,
    FIELD_SIZE,
    MAX_ENEMIES_PER_WAVE,
    MAX_WAVES,
    type EnemyInput,
} from "./planner-model";

const FIELD = cn(PUBLIC_INPUT, "w-full px-2 py-1");
const LABEL = "flex flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300";

function EnemyRow({ enemy, backRow, onChange, onRemove }: { enemy: EnemyInput; backRow: boolean; onChange: (e: EnemyInput) => void; onRemove?: () => void }) {
    const t = useTranslations("FgoPlanner");
    const locale = useLocale();
    const set = (patch: Partial<EnemyInput>) => onChange({ ...enemy, ...patch });
    // 從關卡匯入的敵人（有名字）預設收成一行：通常不用改，9 張完整表單會把「回合」推到好幾個螢幕外（2026-12-12 巡檢）。
    // 手動新增的（沒名字）本來就是要填的，維持展開
    const [open, setOpen] = useState(!enemy.name);
    return (
        <div className={cn("flex flex-col gap-2 rounded border p-2", backRow ? "border-dashed border-neutral-300 dark:border-neutral-600" : "border-neutral-200 dark:border-neutral-700")}>
            {backRow && <span className="text-xs text-neutral-500 dark:text-neutral-400">{t("backRow")}</span>}
            {enemy.name && (
                <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-2 text-left">
                    <AtlasImg src={enemy.face} alt="" size={28} />
                    <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{enemy.name}</span>
                        <span className="block text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                            {CLASS_LABEL[enemy.className] ?? enemy.className} · {t(`attr.${enemy.attribute}`)} · HP {enemy.hp.toLocaleString(locale)}
                        </span>
                    </span>
                    <ChevronDown size={16} aria-hidden className={cn("shrink-0 text-neutral-500 transition-transform dark:text-neutral-400", open && "rotate-180")} />
                </button>
            )}
            {open && (
            <>
                {/* 固定 2 欄：寬螢幕下每波卡片只有 1/3 寬，排 4 欄職階與 HP 會被截斷 */}
                <div className="grid grid-cols-2 gap-2">
                    <label className={LABEL}>
                        {t("class")}
                        <select value={enemy.className} onChange={(e) => set({ className: e.target.value })} className={FIELD}>
                            {/* 匯入的敵人可能是 beastII 這類特殊職階 */}
                            {!(ENEMY_CLASSES as readonly string[]).includes(enemy.className) && <option value={enemy.className}>{CLASS_LABEL[enemy.className] ?? enemy.className}</option>}
                            {ENEMY_CLASSES.map((c) => (
                                <option key={c} value={c}>
                                    {CLASS_LABEL[c]}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className={LABEL}>
                        {t("attribute")}
                        <select value={enemy.attribute} onChange={(e) => set({ attribute: e.target.value })} className={FIELD}>
                            {ATTRIBUTES.map((a) => (
                                <option key={a} value={a}>
                                    {t(`attr.${a}`)}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className={LABEL}>
                        {t("hp")}
                        <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            value={enemy.hp}
                            onChange={(e) => {
                                const v = Math.round(Number(e.target.value));
                                if (Number.isFinite(v) && v > 0) set({ hp: v });
                            }}
                            className={FIELD}
                        />
                    </label>
                    <label className={LABEL} title={t("tdRateHint")}>
                        {t("tdRate")}
                        <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step={10}
                            value={enemy.tdRate / 10}
                            onChange={(e) => {
                                const v = Math.round(Number(e.target.value) * 10);
                                if (Number.isFinite(v) && v >= 0) set({ tdRate: v });
                            }}
                            className={FIELD}
                        />
                    </label>
                </div>
                <div className="flex items-start justify-between gap-2">
                    <details className="text-xs">
                        <summary className="cursor-pointer text-neutral-600 dark:text-neutral-300">
                            {t("traits")}
                            {enemy.traits.length > 0 && ` (${enemy.traits.length})`}
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                            {COMMON_TRAITS.map((tr) => (
                                <label key={tr.id} className="flex items-center gap-1">
                                    <input
                                        type="checkbox"
                                        checked={enemy.traits.includes(tr.id)}
                                        onChange={(e) =>
                                            set({ traits: e.target.checked ? [...enemy.traits, tr.id] : enemy.traits.filter((x) => x !== tr.id) })
                                        }
                                    />
                                    {t(`trait.${tr.key}`)}
                                </label>
                            ))}
                        </div>
                    </details>
                    {onRemove && (
                        <button type="button" onClick={onRemove} aria-label={t("removeEnemy")} className="rounded p-1 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-700">
                            <X size={14} />
                        </button>
                    )}
                </div>
            </>
            )}
        </div>
    );
}

export default function EnemyWaves({ waves, onChange }: { waves: EnemyInput[][]; onChange: (w: EnemyInput[][]) => void }) {
    const t = useTranslations("FgoPlanner");
    const setWave = (wi: number, list: EnemyInput[]) => onChange(waves.map((w, i) => (i === wi ? list : w)));

    return (
        <div className="grid gap-4 lg:grid-cols-3">
            {waves.map((wave, wi) => (
                <section key={wi} className="flex flex-col gap-2 rounded-lg bg-white p-4 shadow-lg dark:bg-neutral-800" aria-label={t("wave", { n: wi + 1 })}>
                    <div className="flex items-center justify-between">
                        <h3 className="font-semibold">{t("wave", { n: wi + 1 })}</h3>
                        {waves.length > 1 && (
                            <button type="button" onClick={() => onChange(waves.filter((_, i) => i !== wi))} className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400">
                                {t("removeWave")}
                            </button>
                        )}
                    </div>
                    {wave.map((enemy, ei) => (
                        <EnemyRow
                            // key 帶名字：匯入後同位置換成另一隻敵人，要重新決定收合（否則沿用匯入前預設敵人的展開狀態）
                            key={`${ei}-${enemy.name ?? ""}`}
                            enemy={enemy}
                            backRow={ei >= FIELD_SIZE}
                            onChange={(e) => setWave(wi, wave.map((x, i) => (i === ei ? e : x)))}
                            onRemove={wave.length > 1 ? () => setWave(wi, wave.filter((_, i) => i !== ei)) : undefined}
                        />
                    ))}
                    {wave.length < MAX_ENEMIES_PER_WAVE && (
                        <button
                            type="button"
                            onClick={() => setWave(wi, [...wave, { ...wave[wave.length - 1] }])}
                            className="flex items-center justify-center gap-1 rounded border border-dashed border-neutral-300 py-1.5 text-sm text-neutral-600 hover:bg-neutral-50 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700"
                        >
                            <Plus size={14} />
                            {t("addEnemy")}
                        </button>
                    )}
                </section>
            ))}
            {waves.length < MAX_WAVES && (
                <button
                    type="button"
                    onClick={() => onChange([...waves, [defaultEnemy()]])}
                    className="flex min-h-24 items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-300 text-sm text-neutral-600 hover:bg-white/50 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-800/50"
                >
                    <Plus size={16} />
                    {t("addWave")}
                </button>
            )}
        </div>
    );
}
