"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Crosshair, Trash2, X } from "lucide-react";
import { cn } from "@/libs/cn";
import AtlasImg from "./atlas-img";
import { needsAllyTarget, npPercent, type TurnRun } from "./planner-model";
import WarningList from "./warning-list";
import type { MysticCodeSpec, NpResult, SkillAction, SkillSpec, TurnPlan, UnitSpec } from "./_engine/types";

type PendingSkill = { kind: "skill"; unit: number; skill: number } | { kind: "mc"; skill: number };

export default function TurnCard({
    index,
    plan,
    run,
    partyToSlot,
    units,
    mysticCode,
    onChange,
    onRemove,
}: {
    index: number;
    plan: TurnPlan;
    run: TurnRun;
    partyToSlot: number[];
    units: (UnitSpec | null)[];
    mysticCode?: MysticCodeSpec;
    onChange: (plan: TurnPlan) => void;
    onRemove?: () => void;
}) {
    const t = useTranslations("FgoPlanner");
    const locale = useLocale();
    const fmt = new Intl.NumberFormat(locale);
    const [pending, setPending] = useState<PendingSkill | null>(null);

    const { start, analysis } = run;
    const slotParty = (slot: number) => partyToSlot.indexOf(slot);
    const slotName = (slot: number) => units[slot]?.name ?? "";
    const partyName = (p: number) => slotName(partyToSlot[p]);
    const filledSlots = units.flatMap((u, slot) => (u ? [slot] : []));

    const skillOf = (a: { kind: "skill" | "mc"; unit?: number; skill: number }): SkillSpec | undefined =>
        a.kind === "mc" ? mysticCode?.skills[a.skill] : units[a.unit ?? -1]?.skills[a.skill];
    const used = (a: PendingSkill) =>
        plan.skills.some((x) => x.kind === a.kind && x.skill === a.skill && (a.kind === "mc" || (x.kind === "skill" && x.unit === a.unit)));
    const cooldownOf = (a: PendingSkill) => (a.kind === "mc" ? start.mcCooldowns[a.skill] : (start.party[slotParty(a.unit)]?.cooldowns[a.skill] ?? 0));

    const push = (a: PendingSkill, ally?: number) => {
        const action: SkillAction = a.kind === "mc" ? { kind: "mc", skill: a.skill, ally, enemy: plan.enemyTarget } : { kind: "skill", unit: a.unit, skill: a.skill, ally, enemy: plan.enemyTarget };
        onChange({ ...plan, skills: [...plan.skills, action] });
        setPending(null);
    };
    const clickSkill = (a: PendingSkill) => {
        const spec = skillOf(a);
        if (!spec) return;
        if (needsAllyTarget(spec.funcs)) setPending(a);
        else push(a);
    };
    const toggleNp = (slot: number) =>
        onChange({ ...plan, nps: plan.nps.includes(slot) ? plan.nps.filter((s) => s !== slot) : [...plan.nps, slot] });

    const skillBtn = (a: PendingSkill, spec: SkillSpec) => {
        const cd = cooldownOf(a);
        const disabled = cd > 0 || used(a);
        return (
            <button
                key={`${a.kind}-${a.skill}`}
                type="button"
                disabled={disabled}
                onClick={() => clickSkill(a)}
                title={spec.name}
                className={cn(
                    "relative rounded border p-0.5 transition-colors",
                    pending && pending.kind === a.kind && pending.skill === a.skill && (a.kind === "mc" || (pending.kind === "skill" && pending.unit === a.unit))
                        ? "border-primary-600 ring-2 ring-primary-400"
                        : "border-neutral-300 hover:border-primary-500 dark:border-neutral-600",
                    disabled && "cursor-not-allowed opacity-40",
                )}
            >
                <AtlasImg src={spec.icon} alt={spec.name} size={32} />
                {cd > 0 && <span className="absolute inset-0 flex items-center justify-center rounded bg-black/50 text-sm font-bold text-white">{cd}</span>}
            </button>
        );
    };

    const worst = analysis.worst.report;
    const average = analysis.average.report;
    const best = analysis.best.report;
    const findTarget = (list: NpResult[], unit: number, enemy: number) => list.find((n) => n.unit === unit)?.targets.find((x) => x.enemy === enemy);

    const clear = analysis.clearChance;
    const clearLabel = clear >= 1 ? t("clearSure") : clear <= 0 ? t("clearNever") : t("clearChance", { pct: Math.round(clear * 100) });

    return (
        <section className="flex flex-col gap-4 rounded-lg bg-white p-4 shadow-lg dark:bg-neutral-800" aria-label={t("turn", { n: index + 1 })}>
            <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">
                    {t("turn", { n: index + 1 })}
                    <span className="ml-2 text-sm font-normal text-neutral-500">{t("wave", { n: start.wave + 1 })}</span>
                </h3>
                {onRemove && (
                    <button type="button" onClick={onRemove} aria-label={t("removeTurn")} className="rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-red-600 dark:hover:bg-neutral-700">
                        <Trash2 size={16} />
                    </button>
                )}
            </div>

            {/* 敵人：點選設為單體目標 */}
            <div className="grid grid-cols-3 gap-2">
                {start.enemies.map((e, ei) => {
                    const dead = e.hp <= 0;
                    const selected = (plan.enemyTarget ?? start.enemies.findIndex((x) => x.hp > 0)) === ei;
                    return (
                        <button
                            key={ei}
                            type="button"
                            disabled={dead}
                            onClick={() => onChange({ ...plan, enemyTarget: ei })}
                            className={cn(
                                "flex flex-col gap-1 rounded border p-2 text-left text-xs transition-colors",
                                selected && !dead ? "border-primary-600 bg-primary-50 dark:bg-primary-900/30" : "border-neutral-200 dark:border-neutral-700",
                                dead && "opacity-40",
                            )}
                        >
                            <span className="flex min-w-0 items-center gap-1 font-medium">
                                {selected && !dead && <Crosshair size={12} className="shrink-0 text-primary-600" />}
                                {e.spec.face && <AtlasImg src={e.spec.face} size={20} />}
                                <span className="truncate">{e.spec.name}</span>
                            </span>
                            <span className="tabular-nums">HP {fmt.format(Math.max(e.hp, 0))}</span>
                            <span className="h-1 overflow-hidden rounded bg-neutral-200 dark:bg-neutral-700">
                                <span className="block h-full bg-red-500" style={{ width: `${Math.max(0, Math.min(100, (e.hp / e.spec.hp) * 100))}%` }} />
                            </span>
                            {!dead && <span className="tabular-nums text-neutral-500">{t("kill", { pct: Math.round((analysis.killChance[ei] ?? 0) * 100) })}</span>}
                        </button>
                    );
                })}
            </div>

            {start.reserve.length > 0 && <p className="-mt-2 text-xs text-neutral-500">{t("reserve", { n: start.reserve.length })}</p>}

            {/* 我方：技能與寶具 */}
            <div className="flex flex-col gap-2">
                {filledSlots.map((slot) => {
                    const u = units[slot]!;
                    const p = slotParty(slot);
                    const npOrder = plan.nps.indexOf(slot);
                    return (
                        <div key={slot} className="flex flex-wrap items-center gap-2">
                            <AtlasImg src={u.face} alt={u.name} size={36} />
                            <span className="w-16 text-xs tabular-nums text-neutral-600 dark:text-neutral-300">NP {npPercent(start.party[p]?.np ?? 0)}%</span>
                            <div className="flex gap-1">{u.skills.map((s, k) => skillBtn({ kind: "skill", unit: slot, skill: k }, s))}</div>
                            <button
                                type="button"
                                onClick={() => toggleNp(slot)}
                                className={cn(
                                    "ml-auto rounded px-3 py-1.5 text-sm font-semibold transition-colors",
                                    npOrder >= 0 ? "bg-primary-600 text-white" : "border border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700",
                                )}
                            >
                                {npOrder >= 0 ? t("npOrder", { n: npOrder + 1 }) : t("np")}
                            </button>
                        </div>
                    );
                })}
                {mysticCode && (
                    <div className="flex items-center gap-2">
                        <span className="w-[calc(36px+4rem+0.5rem)] text-xs text-neutral-600 dark:text-neutral-300">{t("mysticCode")}</span>
                        <div className="flex gap-1">{mysticCode.skills.map((s, k) => skillBtn({ kind: "mc", skill: k }, s))}</div>
                    </div>
                )}
            </div>

            {pending && (
                <div className="flex flex-wrap items-center gap-2 rounded bg-primary-50 p-2 text-sm dark:bg-primary-900/30">
                    <span>{t("targetAlly")}</span>
                    {filledSlots.map((slot) => (
                        <button key={slot} type="button" onClick={() => push(pending, slot)} className="flex items-center gap-1 rounded border border-primary-300 bg-white px-2 py-1 dark:border-primary-700 dark:bg-neutral-800">
                            <AtlasImg src={units[slot]?.face} size={20} />
                            <span className="max-w-24 truncate">{slotName(slot)}</span>
                        </button>
                    ))}
                    <button type="button" onClick={() => setPending(null)} className="text-neutral-500 underline">
                        {t("cancel")}
                    </button>
                </div>
            )}

            {/* 施放順序 */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-neutral-500">{t("actions")}</span>
                {plan.skills.length === 0 && <span className="text-neutral-400">{t("noActions")}</span>}
                {plan.skills.map((a, i) => {
                    const spec = skillOf(a);
                    const who = a.kind === "mc" ? t("mysticCode") : slotName(a.unit);
                    return (
                        <span key={i} className="flex items-center gap-1 rounded-full bg-neutral-100 py-0.5 pl-1 pr-1.5 dark:bg-neutral-700">
                            <AtlasImg src={spec?.icon} size={16} />
                            <span className="max-w-32 truncate">
                                {who} S{a.skill + 1}
                                {a.ally !== undefined && ` → ${slotName(a.ally)}`}
                            </span>
                            <button type="button" aria-label={t("remove")} onClick={() => onChange({ ...plan, skills: plan.skills.filter((_, j) => j !== i) })} className="text-neutral-500 hover:text-red-600">
                                <X size={12} />
                            </button>
                        </span>
                    );
                })}
            </div>

            {/* 結果 */}
            {plan.nps.length > 0 && (
                <div className="flex flex-col gap-2 border-t border-neutral-200 pt-3 text-sm dark:border-neutral-700">
                    <p className={cn("font-semibold", clear >= 1 ? "text-primary-700 dark:text-primary-400" : clear <= 0 ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400")}>{clearLabel}</p>
                    {worst.nps.map((np, k) => (
                        <div key={k} className="flex flex-col gap-1">
                            <p className="text-xs text-neutral-500">
                                {t("npOrder", { n: k + 1 })} · {partyName(np.unit)} · OC{np.oc} · {t("refund")} {npPercent(np.refund)}%
                            </p>
                            <ul className="grid gap-1 sm:grid-cols-3">
                                {np.targets.map((tg) => {
                                    const hi = findTarget(best.nps, np.unit, tg.enemy)?.damage ?? tg.damage;
                                    return (
                                        <li key={tg.enemy} className="rounded bg-neutral-50 px-2 py-1 text-xs tabular-nums dark:bg-neutral-900/40">
                                            <span className="font-medium">{start.enemies[tg.enemy]?.spec.name}</span> {fmt.format(tg.damage)} – {fmt.format(hi)}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        <span className="text-neutral-500">{t("npAfter")}</span>
                        {worst.npAfter.map((np, p) => (
                            <span key={p} className="tabular-nums">
                                {partyName(p)} {npPercent(np)}%
                                {average.npAfter[p] !== np && <span className="text-neutral-500"> ({npPercent(average.npAfter[p])}%)</span>}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            <WarningList warnings={worst.warnings} partyName={partyName} />
        </section>
    );
}
