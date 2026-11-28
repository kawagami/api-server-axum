"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, Loader2, Plus, RotateCcw } from "lucide-react";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import EnemyWaves from "./enemy-waves";
import PartySlot from "./party-slot";
import PickerModal, { type PickerItem } from "./picker-modal";
import TurnCard from "./turn-card";
import WarningList from "./warning-list";
import { useFgoData } from "./useFgoData";
import {
    defaultSlotConfig,
    emptyPlanner,
    parsePlanner,
    runPlanner,
    STORAGE_KEY,
    toEnemySpec,
    toUnitConfig,
    type PlannerState,
    type SlotConfig,
} from "./planner-model";
import { fetchEquipIndex, fetchServantIndex } from "./_atlas/client";
import { buildMysticCode, buildUnit } from "./_atlas/normalize";
import type { UnitSpec } from "./_engine/types";

type Picker = { kind: "servant" | "ce"; slot: number };

const loadServants = (): Promise<PickerItem[]> => fetchServantIndex();
const loadEquips = (): Promise<PickerItem[]> => fetchEquipIndex();

export default function FgoPlanner() {
    const t = useTranslations("FgoPlanner");
    const [planner, setPlanner] = useState<PlannerState>(emptyPlanner);
    const [picker, setPicker] = useState<Picker | null>(null);
    // 用 state 而不是 ref：讀檔那一輪 commit 裡它還是 false，存檔 effect 才不會先把空白狀態寫回去
    // （ref 版本在 StrictMode 的 effect 重跑下，第二次讀檔會讀到剛被覆寫的空白存檔）
    const [restored, setRestored] = useState(false);

    useEffect(() => {
        try {
            const saved = parsePlanner(localStorage.getItem(STORAGE_KEY));
            // localStorage 是 client-only，mount 後才讀得到（在 render 期讀會 hydration 不一致）
            // eslint-disable-next-line react-hooks/set-state-in-effect
            if (saved) setPlanner(saved);
        } catch {
            // 私密瀏覽等讀不到：用預設值
        }
        setRestored(true);
    }, []);

    useEffect(() => {
        if (!restored) return;
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(planner));
        } catch {
            // 存不進去不影響功能
        }
    }, [planner, restored]);

    const svtIds = planner.slots.flatMap((s) => (s ? [s.svtId] : []));
    const ceIds = planner.slots.flatMap((s) => (s && s.cfg.ceId !== null ? [s.cfg.ceId] : []));
    const data = useFgoData(svtIds, ceIds);

    const units = useMemo(
        () =>
            planner.slots.map((s): UnitSpec | null => {
                const raw = s && data.servants[s.svtId];
                if (!s || !raw) return null;
                const ce = s.cfg.ceId !== null ? data.equips[s.cfg.ceId] : undefined;
                try {
                    return buildUnit(raw, toUnitConfig(s.cfg, raw, ce));
                } catch {
                    return null;
                }
            }),
        [planner.slots, data.servants, data.equips],
    );

    const mysticCode = useMemo(() => {
        const raw = planner.mc && data.mysticCodes?.find((m) => m.id === planner.mc?.id);
        return raw && planner.mc ? buildMysticCode(raw, planner.mc.level) : undefined;
    }, [planner.mc, data.mysticCodes]);

    const run = useMemo(() => {
        if (!data.tables || !units.some(Boolean)) return null;
        return runPlanner({
            units,
            mysticCode,
            waves: planner.waves.map((w) => w.map(toEnemySpec)),
            turns: planner.turns,
            tables: data.tables,
        });
    }, [data.tables, units, mysticCode, planner.waves, planner.turns]);

    const update = useCallback((patch: Partial<PlannerState>) => setPlanner((p) => ({ ...p, ...patch })), []);

    const setSlotCfg = (slot: number, cfg: SlotConfig) =>
        setPlanner((p) => ({ ...p, slots: p.slots.map((s, i) => (i === slot && s ? { ...s, cfg } : s)) }));

    const clearSlot = (slot: number) =>
        setPlanner((p) => ({
            ...p,
            slots: p.slots.map((s, i) => (i === slot ? null : s)),
            // 這格的技能與寶具指令一併拿掉
            turns: p.turns.map((tp) => ({
                ...tp,
                skills: tp.skills.filter((a) => !(a.kind === "skill" && a.unit === slot) && a.ally !== slot),
                nps: tp.nps.filter((n) => n !== slot),
            })),
        }));

    const pick = (id: number) => {
        if (!picker) return;
        const { kind, slot } = picker;
        setPicker(null);
        setPlanner((p) => ({
            ...p,
            slots: p.slots.map((s, i) => {
                if (i !== slot) return s;
                if (kind === "servant") {
                    // 換人時保留禮裝與助戰設定，等級回到預設（最高等級）
                    const base = s?.cfg ?? defaultSlotConfig();
                    return { svtId: id, cfg: { ...defaultSlotConfig(), ceId: base.ceId, ceLevel: base.ceLevel, ceMlb: base.ceMlb, support: base.support } };
                }
                return s ? { ...s, cfg: { ...s.cfg, ceId: id, ceLevel: 0 } } : s;
            }),
        }));
    };

    const reset = () => {
        // 前台破壞性操作沿用原生 confirm（見 ARCHITECTURE「一次性提示」）
        if (window.confirm(t("resetConfirm"))) setPlanner(emptyPlanner());
    };

    if (data.failed) {
        return (
            <div role="alert" className="flex flex-col items-center gap-3 rounded-lg bg-white p-8 text-sm shadow-lg dark:bg-neutral-800">
                <p className="text-red-600 dark:text-red-400">{t("loadFailed")}</p>
                <button type="button" onClick={data.retry} className="rounded border border-neutral-300 px-4 py-1.5 dark:border-neutral-600">
                    {t("retry")}
                </button>
            </div>
        );
    }

    if (!data.tables) {
        return (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-neutral-500">
                <Loader2 className="animate-spin text-primary-600" />
                {t("loading")}
            </div>
        );
    }

    const visibleTurns = run?.turns.length ?? 0;
    const sectionTitle = "text-lg font-semibold text-neutral-800 dark:text-neutral-100";

    return (
        <>
            <section className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <h2 className={sectionTitle}>{t("party")}</h2>
                    <button type="button" onClick={reset} className="flex items-center gap-1 text-xs text-neutral-500 hover:text-red-600">
                        <RotateCcw size={14} />
                        {t("reset")}
                    </button>
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                    {planner.slots.map((slot, i) => (
                        <PartySlot
                            key={i}
                            index={i}
                            slot={slot}
                            servant={slot ? data.servants[slot.svtId] : undefined}
                            equip={slot && slot.cfg.ceId !== null ? data.equips[slot.cfg.ceId] : undefined}
                            unit={units[i]}
                            onPickServant={() => setPicker({ kind: "servant", slot: i })}
                            onPickCe={() => setPicker({ kind: "ce", slot: i })}
                            onChange={(cfg) => setSlotCfg(i, cfg)}
                            onClear={() => clearSlot(i)}
                        />
                    ))}
                </div>
                <div className="flex flex-wrap items-end gap-3 rounded-lg bg-white p-4 shadow-lg dark:bg-neutral-800">
                    <label className="flex min-w-48 flex-1 flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300">
                        {t("mysticCode")}
                        <select
                            value={planner.mc?.id ?? ""}
                            onChange={(e) => {
                                const id = Number(e.target.value);
                                update({ mc: e.target.value ? { id, level: planner.mc?.level ?? 10 } : null });
                            }}
                            className={cn(PUBLIC_INPUT, "w-full px-2 py-1")}
                        >
                            <option value="">{t("noMysticCode")}</option>
                            {data.mysticCodes?.map((m) => (
                                <option key={m.id} value={m.id}>
                                    {m.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    {planner.mc && (
                        <label className="flex flex-col gap-0.5 text-xs text-neutral-600 dark:text-neutral-300">
                            {t("mcLevel")}
                            <select
                                value={planner.mc.level}
                                onChange={(e) => planner.mc && update({ mc: { id: planner.mc.id, level: Number(e.target.value) } })}
                                className={cn(PUBLIC_INPUT, "px-2 py-1")}
                            >
                                {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => (
                                    <option key={v} value={v}>
                                        {v}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                </div>
            </section>

            <section className="flex flex-col gap-3">
                <h2 className={sectionTitle}>{t("enemies")}</h2>
                <EnemyWaves waves={planner.waves} onChange={(waves) => update({ waves })} />
            </section>

            <section className="flex flex-col gap-3">
                <h2 className={sectionTitle}>{t("turns")}</h2>
                {!run ? (
                    <p className="rounded-lg bg-white p-4 text-sm text-neutral-500 shadow-lg dark:bg-neutral-800">{t("needServant")}</p>
                ) : (
                    <>
                        <p className="text-xs text-neutral-500">{t("worstNote")}</p>
                        {/* 開場被動（職階技能、附加技能、禮裝）裡未模擬的效果 */}
                        <WarningList warnings={run.initWarnings} partyName={(p) => units[run.partyToSlot[p]]?.name ?? ""} />
                        {run.turns.map((tr, i) => (
                            <TurnCard
                                key={i}
                                index={i}
                                plan={planner.turns[i]}
                                run={tr}
                                partyToSlot={run.partyToSlot}
                                units={units}
                                mysticCode={mysticCode}
                                onChange={(plan) => update({ turns: planner.turns.map((p, j) => (j === i ? plan : p)) })}
                                onRemove={planner.turns.length > 1 ? () => update({ turns: planner.turns.filter((_, j) => j !== i) }) : undefined}
                            />
                        ))}
                        {run.finished ? (
                            <p className="flex items-center gap-2 rounded-lg bg-primary-50 p-4 text-sm font-semibold text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
                                <CheckCircle2 size={18} />
                                {t("allCleared", { turns: visibleTurns })}
                            </p>
                        ) : (
                            visibleTurns === planner.turns.length && (
                                <button
                                    type="button"
                                    onClick={() => update({ turns: [...planner.turns, { skills: [], nps: [] }] })}
                                    className="flex items-center justify-center gap-1 rounded-lg border border-dashed border-neutral-300 py-3 text-sm text-neutral-600 hover:bg-white/50 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-800/50"
                                >
                                    <Plus size={16} />
                                    {t("addTurn")}
                                </button>
                            )
                        )}
                    </>
                )}
            </section>

            {picker && (
                <PickerModal
                    title={picker.kind === "servant" ? t("pickServant") : t("pickCe")}
                    load={picker.kind === "servant" ? loadServants : loadEquips}
                    withClassFilter={picker.kind === "servant"}
                    onPick={pick}
                    onClose={() => setPicker(null)}
                />
            )}
        </>
    );
}
