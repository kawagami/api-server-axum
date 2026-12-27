import { useState } from "react";
import { useTranslations } from "use-intl";
import { Plus, Trash2 } from "lucide-react";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import { cn } from "@/libs/cn";
import {
    DEFAULT_SHIFTS,
    dropCellValue,
    freeShiftCode,
    MAX_CODE_LEN,
    MAX_LEAVES,
    MAX_NEED,
    MAX_SHIFT_NAME_LEN,
    MAX_SHIFTS,
    MAX_TITLE_LEN,
    type LeaveDef,
    type RosterSave,
    type ShiftDef,
} from "./model";
import { HINT, LABEL, SECONDARY_BTN, SMALL_ARMED_BTN, SMALL_SECONDARY_BTN } from "./styles";
import { useArmed } from "./use-armed";

type Update = (fn: (save: RosterSave) => RosterSave) => void;

/** 只留數字、夾在範圍內；清空回 null（交給呼叫端決定空值的意思） */
function numberInput(raw: string, max: number): number | null {
    const digits = raw.replace(/\D/g, "").slice(0, 2);
    return digits ? Math.min(max, Number(digits)) : null;
}

/** 班別（代碼、名稱、平日／假日最少人數）、假別與規則（應休天數、連續上班上限、不可接的班） */
export default function RulesEditor({
    save,
    update,
    shiftLabel,
    autoOff,
}: {
    save: RosterSave;
    update: Update;
    shiftLabel: (id: string) => string;
    /** 本月假日天數 = 應休天數的自動值 */
    autoOff: number;
}) {
    const t = useTranslations("Roster");
    const [armed, press] = useArmed();
    /** 連續上班上限打到一半的字；null = 沒在編輯。清空時不能立刻補 1：再打 5 會變成 15 */
    const [maxDraft, setMaxDraft] = useState<string | null>(null);

    const patchShift = (id: string, value: Partial<ShiftDef>) =>
        update(s => ({ ...s, shifts: s.shifts.map(x => (x.id === id ? { ...x, ...value } : x)) }));

    const addShift = () =>
        update(s => {
            const id = `s${Date.now().toString(36)}`;
            return { ...s, shifts: [...s.shifts, { id, code: freeShiftCode(s.shifts, s.shifts.length + 1), name: "", weekday: 1, holiday: 1 }] };
        });

    /** 代碼清空後離開欄位要補的值：預設三班用回 D / E / N，自訂班別補數字（id 是亂碼，不能拿來顯示） */
    const blankCode = (id: string) => {
        const others = save.shifts.filter(x => x.id !== id);
        const isDefault = DEFAULT_SHIFTS.some(x => x.id === id);
        return isDefault && !others.some(x => x.code === id) ? id : freeShiftCode(others, save.shifts.findIndex(x => x.id === id) + 1);
    };

    const removeShift = (id: string) =>
        update(s => ({
            ...s,
            shifts: s.shifts.filter(x => x.id !== id),
            forbidden: s.forbidden.filter(pair => !pair.split(">").includes(id)),
            staff: s.staff.map(p => ({ ...p, denied: p.denied.filter(d => d !== id) })),
            sheets: dropCellValue(s.sheets, id),
        }));

    const patchLeave = (id: string, value: Partial<LeaveDef>) =>
        update(s => ({ ...s, leaves: s.leaves.map(x => (x.id === id ? { ...x, ...value } : x)) }));

    const addLeave = () =>
        update(s => ({ ...s, leaves: [...s.leaves, { id: `l${Date.now().toString(36)}`, code: t("leaveNewCode"), name: "" }] }));

    const removeLeave = (id: string) =>
        update(s => ({ ...s, leaves: s.leaves.filter(x => x.id !== id), sheets: dropCellValue(s.sheets, id) }));

    const toggleForbidden = (key: string) =>
        update(s => ({
            ...s,
            forbidden: s.forbidden.includes(key) ? s.forbidden.filter(f => f !== key) : [...s.forbidden, key],
        }));

    const cell = "border-b border-neutral-200 dark:border-neutral-700 p-2";

    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
                <h3 className={LABEL}>{t("shiftsHeading")}</h3>
                <div className="overflow-x-auto">
                    <table className="text-sm">
                        <thead>
                            <tr className="text-left text-neutral-600 dark:text-neutral-300">
                                <th className={cell}>{t("shiftCode")}</th>
                                <th className={cell}>{t("shiftName")}</th>
                                <th className={cell}>{t("needWeekday")}</th>
                                <th className={cell}>{t("needHoliday")}</th>
                                <th className={cell} />
                            </tr>
                        </thead>
                        <tbody>
                            {save.shifts.map(shift => (
                                <tr key={shift.id}>
                                    <td className={cell}>
                                        <input
                                            aria-label={t("shiftCode")}
                                            value={shift.code}
                                            maxLength={MAX_CODE_LEN}
                                            onChange={e => patchShift(shift.id, { code: e.target.value.trim() })}
                                            onBlur={e => !e.target.value.trim() && patchShift(shift.id, { code: blankCode(shift.id) })}
                                            className={cn("w-16 text-center font-semibold", PUBLIC_INPUT)}
                                        />
                                    </td>
                                    <td className={cell}>
                                        <input
                                            aria-label={t("shiftName")}
                                            value={shift.name}
                                            maxLength={MAX_SHIFT_NAME_LEN}
                                            placeholder={shiftLabel(shift.id)}
                                            onChange={e => patchShift(shift.id, { name: e.target.value })}
                                            className={cn("w-28", PUBLIC_INPUT)}
                                        />
                                    </td>
                                    {(["weekday", "holiday"] as const).map(key => (
                                        <td key={key} className={cell}>
                                            <input
                                                aria-label={`${shiftLabel(shift.id)} ${t(key === "weekday" ? "needWeekday" : "needHoliday")}`}
                                                type="text"
                                                inputMode="numeric"
                                                value={shift[key]}
                                                onChange={e => patchShift(shift.id, { [key]: numberInput(e.target.value, MAX_NEED) ?? 0 })}
                                                className={cn("w-16 text-center", PUBLIC_INPUT)}
                                            />
                                        </td>
                                    ))}
                                    <td className={cell}>
                                        {save.shifts.length > 1 && (
                                            <button
                                                type="button"
                                                onClick={() => press(`shift:${shift.id}`, () => removeShift(shift.id))}
                                                className={armed === `shift:${shift.id}` ? SMALL_ARMED_BTN : SMALL_SECONDARY_BTN}
                                            >
                                                <Trash2 size={16} />
                                                {armed === `shift:${shift.id}` ? t("removeConfirm") : t("remove")}
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {save.shifts.length < MAX_SHIFTS && (
                    <button type="button" onClick={addShift} className={cn(SECONDARY_BTN, "self-start")}>
                        <Plus size={18} /> {t("addShift")}
                    </button>
                )}
                <p className={HINT}>{t("shiftsHint")}</p>
            </div>

            <div className="flex flex-col gap-2">
                <h3 className={LABEL}>{t("leavesHeading")}</h3>
                {save.leaves.length > 0 && (
                    <div className="overflow-x-auto">
                        <table className="text-sm">
                            <thead>
                                <tr className="text-left text-neutral-600 dark:text-neutral-300">
                                    <th className={cell}>{t("shiftCode")}</th>
                                    <th className={cell}>{t("shiftName")}</th>
                                    <th className={cell} />
                                </tr>
                            </thead>
                            <tbody>
                                {save.leaves.map(leave => (
                                    <tr key={leave.id}>
                                        <td className={cell}>
                                            <input
                                                aria-label={`${leave.name || leave.code} ${t("shiftCode")}`}
                                                value={leave.code}
                                                maxLength={MAX_CODE_LEN}
                                                onChange={e => patchLeave(leave.id, { code: e.target.value.trim() })}
                                                onBlur={e => !e.target.value.trim() && patchLeave(leave.id, { code: t("leaveNewCode") })}
                                                className={cn("w-16 text-center font-semibold", PUBLIC_INPUT)}
                                            />
                                        </td>
                                        <td className={cell}>
                                            <input
                                                aria-label={`${leave.name || leave.code} ${t("shiftName")}`}
                                                value={leave.name}
                                                maxLength={MAX_SHIFT_NAME_LEN}
                                                onChange={e => patchLeave(leave.id, { name: e.target.value })}
                                                className={cn("w-28", PUBLIC_INPUT)}
                                            />
                                        </td>
                                        <td className={cell}>
                                            <button
                                                type="button"
                                                onClick={() => press(`leave:${leave.id}`, () => removeLeave(leave.id))}
                                                className={armed === `leave:${leave.id}` ? SMALL_ARMED_BTN : SMALL_SECONDARY_BTN}
                                            >
                                                <Trash2 size={16} />
                                                {armed === `leave:${leave.id}` ? t("removeConfirm") : t("remove")}
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {save.leaves.length < MAX_LEAVES && (
                    <button type="button" onClick={addLeave} className={cn(SECONDARY_BTN, "self-start")}>
                        <Plus size={18} /> {t("addLeave")}
                    </button>
                )}
                <p className={HINT}>{t("leavesHint")}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t("offDefaultLabel")}</span>
                    <input
                        type="text"
                        inputMode="numeric"
                        value={save.offDefault ?? ""}
                        placeholder={String(autoOff)}
                        onChange={e => update(s => ({ ...s, offDefault: numberInput(e.target.value, 31) }))}
                        className={PUBLIC_INPUT}
                    />
                    <span className={HINT}>{t("offDefaultHint", { count: autoOff })}</span>
                </label>
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t("maxConsecutiveLabel")}</span>
                    <input
                        type="text"
                        inputMode="numeric"
                        value={maxDraft ?? save.maxConsecutive}
                        onChange={e => {
                            const value = numberInput(e.target.value, 31);
                            setMaxDraft(value === null ? "" : String(value));
                            if (value) update(s => ({ ...s, maxConsecutive: value }));
                        }}
                        onBlur={() => setMaxDraft(null)}
                        className={PUBLIC_INPUT}
                    />
                    <span className={HINT}>{t("maxConsecutiveHint")}</span>
                </label>
                <label className="flex flex-col gap-1">
                    <span className={LABEL}>{t("titleLabel")}</span>
                    <input
                        value={save.title}
                        maxLength={MAX_TITLE_LEN}
                        placeholder={t("titlePlaceholder")}
                        onChange={e => update(s => ({ ...s, title: e.target.value }))}
                        className={PUBLIC_INPUT}
                    />
                    <span className={HINT}>{t("titleHint")}</span>
                </label>
            </div>

            <div className="flex flex-col gap-2">
                <h3 className={LABEL}>{t("forbiddenHeading")}</h3>
                <div className="overflow-x-auto">
                    <table className="text-sm">
                        <thead>
                            <tr>
                                <th className={cn(cell, "text-left font-normal text-neutral-500 dark:text-neutral-400")}>{t("prevNext")}</th>
                                {save.shifts.map(to => (
                                    <th key={to.id} scope="col" className={cn(cell, "text-center")} title={shiftLabel(to.id)}>
                                        {to.code}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {save.shifts.map(from => (
                                <tr key={from.id}>
                                    <th scope="row" className={cn(cell, "text-left")} title={shiftLabel(from.id)}>
                                        {from.code}
                                    </th>
                                    {save.shifts.map(to => {
                                        const key = `${from.id}>${to.id}`;
                                        return (
                                            <td key={to.id} className={cn(cell, "text-center")}>
                                                <input
                                                    type="checkbox"
                                                    aria-label={t("forbiddenPair", { from: shiftLabel(from.id), to: shiftLabel(to.id) })}
                                                    checked={save.forbidden.includes(key)}
                                                    onChange={() => toggleForbidden(key)}
                                                    className="size-5 accent-primary-700"
                                                />
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <p className={HINT}>{t("forbiddenHint")}</p>
            </div>
        </div>
    );
}
