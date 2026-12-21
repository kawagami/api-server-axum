"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowDown, ArrowUp, Trash2, UserPlus } from "lucide-react";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import { cn } from "@/libs/cn";
import { MAX_STAFF, MAX_STAFF_NAME_LEN, parseNames, type RosterSave, type StaffDef } from "./model";
import { HINT, LABEL, SECONDARY_BTN, SMALL_ARMED_BTN, SMALL_SECONDARY_BTN } from "./styles";
import { useArmed } from "./use-armed";

type Update = (fn: (save: RosterSave) => RosterSave) => void;

/** 人員清單：加入（可一次貼整份名單）、改名、排序、個人應休天數、可上的班別、移除 */
export default function StaffEditor({
    save,
    update,
    shiftLabel,
    offTargetFor,
    onError,
    onAdded,
}: {
    save: RosterSave;
    update: Update;
    shiftLabel: (id: string) => string;
    /** 沒填個人應休時套用的天數（欄位 placeholder 顯示它） */
    offTargetFor: number;
    onError: (message: string) => void;
    onAdded: (count: number) => void;
}) {
    const t = useTranslations("Roster");
    const [input, setInput] = useState("");
    const [armed, press] = useArmed();

    const setStaff = (fn: (staff: StaffDef[]) => StaffDef[]) => update(s => ({ ...s, staff: fn(s.staff) }));
    const patch = (id: string, value: Partial<StaffDef>) =>
        setStaff(list => list.map(p => (p.id === id ? { ...p, ...value } : p)));

    const add = () => {
        const names = parseNames(input);
        if (!names.length) return;
        if (names.some(n => [...n].length > MAX_STAFF_NAME_LEN)) {
            onError(t("nameTooLong", { max: MAX_STAFF_NAME_LEN }));
            return;
        }
        const existing = new Set(save.staff.map(p => p.name));
        const fresh = names.filter(n => !existing.has(n));
        if (!fresh.length) {
            onError(t("duplicateName"));
            return;
        }
        if (save.staff.length + fresh.length > MAX_STAFF) {
            onError(t("tooManyStaff", { max: MAX_STAFF }));
            return;
        }
        // id 只要在這份存檔裡不重複；格子以 id 對應，改名不會掉資料
        const base = Date.now().toString(36);
        setStaff(list => [...list, ...fresh.map((name, i) => ({ id: `${base}-${i}`, name, offTarget: null, denied: [] }))]);
        setInput("");
        onAdded(fresh.length);
    };

    const move = (index: number, delta: number) =>
        setStaff(list => {
            const next = [...list];
            const [item] = next.splice(index, 1);
            next.splice(index + delta, 0, item);
            return next;
        });

    return (
        <div className="flex flex-col gap-3">
            <label htmlFor="roster-staff-input" className={LABEL}>
                {t("staffHeading", { count: save.staff.length })}
            </label>
            <div className="flex gap-2">
                <textarea
                    id="roster-staff-input"
                    rows={2}
                    value={input}
                    onChange={e => setInput(e.target.value)}
                    placeholder={t("staffPlaceholder")}
                    className={cn("flex-1 resize-y", PUBLIC_INPUT)}
                />
                <button type="button" onClick={add} className={cn(SECONDARY_BTN, "self-start")}>
                    <UserPlus size={18} /> {t("addStaff")}
                </button>
            </div>

            {save.staff.length === 0 ? (
                <p className={HINT}>{t("staffEmpty")}</p>
            ) : (
                <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-700 rounded-lg border border-neutral-200 dark:border-neutral-700">
                    {save.staff.map((person, index) => (
                        <li key={person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-2 sm:px-3">
                            <span className="w-6 text-right font-mono text-sm text-neutral-500 dark:text-neutral-400">{index + 1}</span>
                            <input
                                aria-label={t("staffName")}
                                value={person.name}
                                maxLength={MAX_STAFF_NAME_LEN}
                                onChange={e => patch(person.id, { name: e.target.value })}
                                onBlur={e => {
                                    const name = e.target.value.trim();
                                    patch(person.id, { name: name || t("unnamed", { n: index + 1 }) });
                                }}
                                className={cn("w-32", PUBLIC_INPUT)}
                            />
                            <label className="flex items-center gap-2 text-sm">
                                {t("offTargetLabel")}
                                <input
                                    type="text"
                                    inputMode="numeric"
                                    value={person.offTarget ?? ""}
                                    placeholder={String(offTargetFor)}
                                    onChange={e => {
                                        const digits = e.target.value.replace(/\D/g, "").slice(0, 2);
                                        patch(person.id, { offTarget: digits ? Math.min(31, Number(digits)) : null });
                                    }}
                                    className={cn("w-14 text-center", PUBLIC_INPUT)}
                                />
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("canWork", { name: person.name })}>
                                <span className="text-sm">{t("canWorkLabel")}</span>
                                {save.shifts.map(shift => {
                                    const ok = !person.denied.includes(shift.id);
                                    return (
                                        <button
                                            key={shift.id}
                                            type="button"
                                            aria-pressed={ok}
                                            title={shiftLabel(shift.id)}
                                            onClick={() =>
                                                patch(person.id, {
                                                    denied: ok ? [...person.denied, shift.id] : person.denied.filter(d => d !== shift.id),
                                                })
                                            }
                                            className={cn(
                                                "min-w-10 rounded-md border px-2 py-1 text-sm font-semibold transition-colors",
                                                ok
                                                    ? "bg-primary-700 text-white border-primary-700"
                                                    : "border-neutral-300 dark:border-neutral-600 text-neutral-500 dark:text-neutral-400 line-through",
                                            )}
                                        >
                                            {shift.code}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="ml-auto flex items-center gap-1">
                                <button
                                    type="button"
                                    aria-label={t("moveUp", { name: person.name })}
                                    disabled={index === 0}
                                    onClick={() => move(index, -1)}
                                    className="rounded-md p-2 hover:bg-neutral-100 dark:hover:bg-neutral-700 disabled:opacity-30 transition-colors"
                                >
                                    <ArrowUp size={18} />
                                </button>
                                <button
                                    type="button"
                                    aria-label={t("moveDown", { name: person.name })}
                                    disabled={index === save.staff.length - 1}
                                    onClick={() => move(index, 1)}
                                    className="rounded-md p-2 hover:bg-neutral-100 dark:hover:bg-neutral-700 disabled:opacity-30 transition-colors"
                                >
                                    <ArrowDown size={18} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => press(`staff:${person.id}`, () => setStaff(list => list.filter(p => p.id !== person.id)))}
                                    className={armed === `staff:${person.id}` ? SMALL_ARMED_BTN : SMALL_SECONDARY_BTN}
                                >
                                    <Trash2 size={16} />
                                    {armed === `staff:${person.id}` ? t("removeConfirm") : t("remove")}
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            <p className={HINT}>{t("staffHint")}</p>
        </div>
    );
}
