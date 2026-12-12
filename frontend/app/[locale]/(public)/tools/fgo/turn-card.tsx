"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Crosshair, Trash2, X } from "lucide-react";
import { cn } from "@/libs/cn";
import AtlasImg from "./atlas-img";
import { isSwapSkill, needsAllyTarget, npPercent, type TurnRun } from "./planner-model";
import WarningList from "./warning-list";
import type { MysticCodeSpec, NpResult, SkillAction, SkillSpec, SwapTarget, TurnPlan, UnitSpec } from "./_engine/types";

type PendingSkill = { kind: "skill"; unit: number; skill: number } | { kind: "mc"; skill: number };
/** 等使用者選目標中的技能；swap = 換人技能（先選換下、再選換上） */
type Pending = PendingSkill & { swap?: { out?: number } };

export default function TurnCard({
    index,
    plan,
    run,
    partyToSlot,
    units,
    labels,
    tags,
    mysticCode,
    onChange,
    onRemove,
}: {
    index: number;
    plan: TurnPlan;
    run: TurnRun;
    partyToSlot: number[];
    units: (UnitSpec | null)[];
    /** 每格的顯示名稱（同名從者已加 `#格子號`），純文字場合用 */
    labels: string[];
    /** 同名從者的 `#格子號`，沒有同名是 null；頭像旁的小標用 */
    tags: (string | null)[];
    mysticCode?: MysticCodeSpec;
    onChange: (plan: TurnPlan) => void;
    onRemove?: () => void;
}) {
    const t = useTranslations("FgoPlanner");
    const locale = useLocale();
    const fmt = new Intl.NumberFormat(locale);
    const [pending, setPending] = useState<Pending | null>(null);
    // 預先選好的我方目標（格子 index）：之後按單體技能直接套用，不必每次再選
    const [allyTarget, setAllyTarget] = useState<number | null>(null);

    // start = 回合開始；afterSkills = 已排的技能放完（冷卻、NP、場上成員看這個，減冷卻當回合就生效）
    const { start, afterSkills, analysis } = run;
    const slotParty = (slot: number) => partyToSlot.indexOf(slot);
    const slotName = (slot: number) => labels[slot] ?? "";
    const partyName = (p: number) => slotName(partyToSlot[p]);
    const filledSlots = units.flatMap((u, slot) => (u ? [slot] : []));
    // 已排的技能（含換人）放完之後的場上成員；其餘已填的格子是後排
    const fieldSlots = afterSkills.field.map((p) => partyToSlot[p]).filter((slot) => units[slot]);
    const benchSlots = filledSlots.filter((slot) => !fieldSlots.includes(slot));

    const skillOf = (a: { kind: "skill" | "mc"; unit?: number; skill: number }): SkillSpec | undefined =>
        a.kind === "mc" ? mysticCode?.skills[a.skill] : units[a.unit ?? -1]?.skills[a.skill];
    // 這回合放過的技能會進冷卻，所以不必另外檢查「已使用」；被減冷卻減到 0 的可以再放
    const cooldownOf = (a: PendingSkill) =>
        a.kind === "mc" ? afterSkills.mcCooldowns[a.skill] : (afterSkills.party[slotParty(a.unit)]?.cooldowns[a.skill] ?? 0);

    const push = (a: PendingSkill, ally?: number, swap?: SwapTarget) => {
        const extra = { ally, enemy: plan.enemyTarget, ...(swap ? { swap } : {}) };
        const action: SkillAction = a.kind === "mc" ? { kind: "mc", skill: a.skill, ...extra } : { kind: "skill", unit: a.unit, skill: a.skill, ...extra };
        onChange({ ...plan, skills: [...plan.skills, action] });
        setPending(null);
    };
    const clickSkill = (a: PendingSkill) => {
        const spec = skillOf(a);
        if (!spec) return;
        if (isSwapSkill(spec.funcs)) setPending({ ...a, swap: {} });
        else if (needsAllyTarget(spec.funcs)) {
            if (allyTarget !== null && fieldSlots.includes(allyTarget)) push(a, allyTarget);
            else setPending(a);
        } else push(a);
    };
    const toggleNp = (slot: number) =>
        onChange({ ...plan, nps: plan.nps.includes(slot) ? plan.nps.filter((s) => s !== slot) : [...plan.nps, slot] });

    const skillBtn = (a: PendingSkill, spec: SkillSpec) => {
        const cd = cooldownOf(a);
        const disabled = cd > 0;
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
                    <span className="ml-2 text-sm font-normal text-neutral-500 dark:text-neutral-400">{t("wave", { n: start.wave + 1 })}</span>
                    {/* 戰鬥中的場地變化（例：千年城），回合開始時還剩幾回合 */}
                    {start.fieldChanges.map((c, ci) => (
                        <span key={ci} className="ml-2 rounded bg-primary-50 px-1.5 py-0.5 text-xs font-normal text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">
                            {c.turn > 0 ? t("fieldChangeLeft", { name: c.name, n: c.turn }) : c.name}
                        </span>
                    ))}
                </h3>
                {onRemove && (
                    <button type="button" onClick={onRemove} aria-label={t("removeTurn")} className="rounded p-1 text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 hover:text-red-600 dark:hover:bg-neutral-700 dark:hover:text-red-400">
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
                            {/* 名稱可折兩行：手機上三欄很窄，單行截斷只剩「ワイバ…」（2026-12-12 巡檢） */}
                            <span className="flex min-w-0 items-start gap-1 font-medium">
                                {selected && !dead && <Crosshair size={12} className="mt-0.5 shrink-0 text-primary-700 dark:text-primary-400" />}
                                {e.spec.face && <AtlasImg src={e.spec.face} size={20} />}
                                <span className="line-clamp-2 break-all">{e.spec.name}</span>
                            </span>
                            <span className="tabular-nums">HP {fmt.format(Math.max(e.hp, 0))}</span>
                            <span className="h-1 overflow-hidden rounded bg-neutral-200 dark:bg-neutral-700">
                                <span className="block h-full bg-red-500" style={{ width: `${Math.max(0, Math.min(100, (e.hp / e.spec.hp) * 100))}%` }} />
                            </span>
                            {!dead && <span className="tabular-nums text-neutral-500 dark:text-neutral-400">{t("kill", { pct: Math.round((analysis.killChance[ei] ?? 0) * 100) })}</span>}
                        </button>
                    );
                })}
            </div>

            {start.reserve.length > 0 && <p className="-mt-2 text-xs text-neutral-500 dark:text-neutral-400">{t("reserve", { n: start.reserve.length })}</p>}

            {/* 我方：技能與寶具 */}
            <div className="flex flex-col gap-2">
                {index === 0 && <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("allyTargetHint")}</p>}
                {fieldSlots.map((slot) => {
                    const u = units[slot]!;
                    const p = slotParty(slot);
                    const npOrder = plan.nps.indexOf(slot);
                    const targeted = allyTarget === slot;
                    return (
                        // 手機上 NP 擺到頭像下方：並排時「NP 100.0%」會折行，把寶具鈕擠到下一行（2026-12-12 巡檢）
                        <div key={slot} className="flex items-center gap-2">
                            <div className="flex w-16 shrink-0 flex-col items-center gap-0.5 sm:w-auto sm:flex-row sm:gap-2">
                                <button
                                    type="button"
                                    // 正在等選目標時，點頭像就是選這個人；否則切換預先指定的目標
                                    onClick={() => (pending && !pending.swap ? push(pending, slot) : setAllyTarget(targeted ? null : slot))}
                                    aria-pressed={targeted}
                                    title={t("allyTargetHint")}
                                    className={cn("relative shrink-0 rounded", targeted ? "ring-2 ring-primary-500" : "hover:ring-2 hover:ring-primary-300")}
                                >
                                    <AtlasImg src={u.face} alt={u.name} size={36} />
                                    {targeted && <Crosshair size={14} className="absolute -right-1 -top-1 rounded-full bg-white text-primary-700 dark:text-primary-400 dark:bg-neutral-800" />}
                                    {tags[slot] && <SlotTag tag={tags[slot]} />}
                                </button>
                                <span className="whitespace-nowrap text-[11px] tabular-nums text-neutral-600 sm:w-16 sm:text-xs dark:text-neutral-300">NP {npPercent(afterSkills.party[p]?.np ?? 0)}%</span>
                            </div>
                            <div className="flex gap-1">{u.skills.map((s, k) => skillBtn({ kind: "skill", unit: slot, skill: k }, s))}</div>
                            <button
                                type="button"
                                onClick={() => toggleNp(slot)}
                                className={cn(
                                    "ml-auto shrink-0 whitespace-nowrap rounded px-3 py-1.5 text-sm font-semibold transition-colors",
                                    npOrder >= 0 ? "bg-primary-700 text-white" : "border border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700",
                                )}
                            >
                                {npOrder >= 0 ? t("npOrder", { n: npOrder + 1 }) : t("np")}
                            </button>
                        </div>
                    );
                })}
                {benchSlots.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                        <span>{t("bench")}</span>
                        {benchSlots.map((slot) => (
                            <span key={slot} className="flex items-center gap-1 opacity-70">
                                <AtlasImg src={units[slot]?.face} alt={slotName(slot)} size={24} />
                                <span className="tabular-nums">NP {npPercent(afterSkills.party[slotParty(slot)]?.np ?? 0)}%</span>
                            </span>
                        ))}
                    </div>
                )}
                {mysticCode && (
                    <div className="flex items-center gap-2">
                        <span className="w-16 shrink-0 text-xs text-neutral-600 sm:w-[calc(36px+4rem+0.5rem)] dark:text-neutral-300">{t("mysticCode")}</span>
                        <div className="flex gap-1">{mysticCode.skills.map((s, k) => skillBtn({ kind: "mc", skill: k }, s))}</div>
                    </div>
                )}
            </div>

            {pending && (
                <div className="flex flex-wrap items-center gap-2 rounded bg-primary-50 p-2 text-sm dark:bg-primary-900/30">
                    <span>{pending.swap ? (pending.swap.out === undefined ? t("swapOut") : t("swapIn")) : t("targetAlly", { skill: skillOf(pending)?.name ?? "" })}</span>
                    {(pending.swap?.out !== undefined ? benchSlots : fieldSlots).map((slot) => (
                        <button
                            key={slot}
                            type="button"
                            onClick={() => {
                                const out = pending.swap?.out;
                                if (!pending.swap) push(pending, slot);
                                else if (out === undefined) setPending({ ...pending, swap: { out: slot } });
                                else push(pending, undefined, { out, in: slot });
                            }}
                            className="flex min-w-0 items-center gap-1 rounded border border-primary-300 bg-white px-2 py-1 dark:border-primary-700 dark:bg-neutral-800"
                        >
                            <AtlasImg src={units[slot]?.face} size={20} />
                            {/* 名字截斷時 #格子號 仍要看得到，所以拆開放 */}
                            <span className="max-w-24 truncate">{units[slot]?.name}</span>
                            {tags[slot] && <span className="shrink-0 tabular-nums text-neutral-500 dark:text-neutral-400">{tags[slot]}</span>}
                        </button>
                    ))}
                    <button type="button" onClick={() => setPending(null)} className="text-neutral-500 dark:text-neutral-400 underline">
                        {t("cancel")}
                    </button>
                </div>
            )}

            {/* 施放順序 */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-neutral-500 dark:text-neutral-400">{t("actions")}</span>
                {plan.skills.length === 0 && <span className="text-neutral-400">{t("noActions")}</span>}
                {plan.skills.map((a, i) => {
                    const spec = skillOf(a);
                    const who = a.kind === "mc" ? t("mysticCode") : slotName(a.unit);
                    // 以前印「斯卡薩哈=斯卡蒂 S1 → 阿周那」，長名字把目標截掉；改成頭像＋技能名＋目標頭像，
                    // 完整文字放 title／aria-label（2026-12-12 巡檢）。技能名也順便解決手機看不到 title 的問題
                    const full = `${who} ${spec?.name ?? `S${a.skill + 1}`}${a.ally !== undefined ? ` → ${slotName(a.ally)}` : ""}${a.swap ? ` ${slotName(a.swap.out)} ⇄ ${slotName(a.swap.in)}` : ""}`;
                    const face = (slot: number) => (
                        <span className="relative shrink-0">
                            <AtlasImg src={units[slot]?.face} alt="" size={18} />
                            {tags[slot] && <SlotTag tag={tags[slot]} small />}
                        </span>
                    );
                    return (
                        <span key={i} title={full} className="flex items-center gap-1 rounded-full bg-neutral-100 py-0.5 pl-1 pr-1.5 dark:bg-neutral-700">
                            {a.kind === "skill" ? face(a.unit) : <span className="shrink-0 text-neutral-500 dark:text-neutral-400">{t("mysticCode")}</span>}
                            <AtlasImg src={spec?.icon} alt="" size={16} />
                            <span className="sr-only">{full}</span>
                            <span aria-hidden className="max-w-28 truncate">{spec?.name ?? `S${a.skill + 1}`}</span>
                            {a.ally !== undefined && (
                                <>
                                    <span aria-hidden className="text-neutral-500 dark:text-neutral-400">→</span>
                                    {face(a.ally)}
                                </>
                            )}
                            {a.swap && (
                                <>
                                    {face(a.swap.out)}
                                    <span aria-hidden className="text-neutral-500 dark:text-neutral-400">⇄</span>
                                    {face(a.swap.in)}
                                </>
                            )}
                            <button type="button" aria-label={t("remove")} onClick={() => onChange({ ...plan, skills: plan.skills.filter((_, j) => j !== i) })} className="text-neutral-500 dark:text-neutral-400 hover:text-red-600 dark:hover:text-red-400">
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
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">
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
                        <span className="text-neutral-500 dark:text-neutral-400">{t("npAfter")}</span>
                        {worst.npAfter.map((np, p) => (
                            <span key={p} className="tabular-nums">
                                {partyName(p)} {npPercent(np)}%
                                {average.npAfter[p] !== np && <span className="text-neutral-500 dark:text-neutral-400"> ({npPercent(average.npAfter[p])}%)</span>}
                            </span>
                        ))}
                    </div>
                </div>
            )}

            <WarningList warnings={worst.warnings} partyName={partyName} />
        </section>
    );
}

/** 同名從者頭像角落的 #格子號 */
function SlotTag({ tag, small }: { tag: string; small?: boolean }) {
    return (
        <span
            className={cn(
                "absolute -bottom-1 -right-1 rounded bg-neutral-800 font-semibold leading-none tabular-nums text-white dark:bg-neutral-100 dark:text-neutral-900",
                small ? "px-0.5 text-[8px]" : "px-1 py-0.5 text-[10px]",
            )}
        >
            {tag}
        </span>
    );
}
