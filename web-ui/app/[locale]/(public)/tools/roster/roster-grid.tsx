import { useMemo } from "react";
import { useLocale, useTranslations } from "use-intl";
import { Eraser } from "lucide-react";
import ScrollFade from "@/components/scroll-fade";
import { cn } from "@/libs/cn";
import type { Problem } from "./engine";
import { cellsOf, locksOf, monthDate, OFF_ID, type RosterSave, type Sheet } from "./model";
import { textWidth } from "./print";
import { HINT, LONG_CODE } from "./styles";

/**
 * 班表本體：上方是「筆」（先選班別，再點格子），下方是一列一人、一欄一天的表。
 *
 * **用「選筆再點格子」而不是「點格子循環切換」**：三班加休有四種值，循環切換要點好幾下、點過頭還得再繞一圈，
 * 對不常用電腦的人尤其容易亂。填預假時一路點「休」就好；特休、病假這類假別也是筆，填了就鎖定。
 * 自己填的格子一律鎖定（粗體加底線），自動排班只動其他格子。
 */
export default function RosterGrid({
    save,
    sheet,
    problem,
    brush,
    onBrush,
    onPaint,
    onToggleHoliday,
    shiftLabel,
    issueCells,
    disabled,
}: {
    save: RosterSave;
    sheet: Sheet | undefined;
    problem: Problem;
    /** 班別 id / 假別 id / `OFF_ID` / null = 清除 */
    brush: string | null;
    onBrush: (brush: string | null) => void;
    onPaint: (staffId: string, day: number) => void;
    onToggleHoliday: (day: number) => void;
    shiftLabel: (id: string) => string;
    /** 違反規則的格子 `"人-天"` */
    issueCells: Set<string>;
    disabled: boolean;
}) {
    const t = useTranslations("Roster");
    const locale = useLocale();
    const { days, holiday, need, offTarget } = problem;

    // 月份是牆上日期，monthDate 用 UTC 建構，格式化也要 UTC（同 tools/roster/roster-table.tsx）
    const columns = useMemo(() => {
        const weekdayFormat = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
        const fullFormat = new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "UTC" });
        return Array.from({ length: days }, (_, d) => {
            const date = monthDate(save.month, d);
            // 日期只放數字：「2日」這類語系格式會把 31 欄撐寬
            return { day: String(d + 1), weekday: weekdayFormat.format(date), full: fullFormat.format(date) };
        });
    }, [days, locale, save.month]);

    const leaveOf = (value: string | null) => save.leaves.find(l => l.id === value);
    const codeOf = (value: string | null) => {
        if (value === null) return "";
        if (value === OFF_ID) return t("offCode");
        return save.shifts.find(s => s.id === value)?.code ?? leaveOf(value)?.code ?? "?";
    };
    const nameOf = (value: string | null) => {
        if (value === null) return t("cellEmpty");
        if (value === OFF_ID) return t("offName");
        const leave = leaveOf(value);
        return leave ? leave.name || leave.code : shiftLabel(value);
    };

    const rows = save.staff.map(person => ({
        person,
        cells: cellsOf(sheet, person.id, days),
        locks: locksOf(sheet, person.id, days),
    }));

    const brushes: { value: string | null; label: string }[] = [
        ...save.shifts.map(s => ({ value: s.id, label: `${s.code}　${shiftLabel(s.id)}` })),
        { value: OFF_ID, label: `${t("offCode")}　${t("offName")}` },
        ...save.leaves.map(l => ({ value: l.id, label: l.name ? `${l.code}　${l.name}` : l.code })),
        { value: null, label: t("brushClear") },
    ];

    const holidayBg = "bg-neutral-100 dark:bg-neutral-900/60";
    const sticky = "sticky left-0 z-10 bg-white dark:bg-neutral-800 whitespace-nowrap";
    const border = "border border-neutral-200 dark:border-neutral-700";

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2">
                <span className="text-base font-medium">{t("brushLabel")}</span>
                <div className="flex flex-wrap gap-2" role="group" aria-label={t("brushLabel")}>
                    {brushes.map(b => (
                        <button
                            key={b.value ?? "clear"}
                            type="button"
                            aria-pressed={brush === b.value}
                            onClick={() => onBrush(b.value)}
                            className={cn(
                                "inline-flex items-center gap-1.5 rounded-lg border-2 px-4 py-2 text-base font-semibold transition-colors",
                                brush === b.value
                                    ? "bg-primary-700 text-white border-primary-700"
                                    : "border-neutral-300 dark:border-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-700",
                            )}
                        >
                            {b.value === null && <Eraser size={18} />}
                            {b.label}
                        </button>
                    ))}
                </div>
                <p className={HINT}>{t("gridHint")}</p>
            </div>

            <ScrollFade>
                <table className="border-collapse text-base">
                    <caption className="sr-only">{t("gridHeading")}</caption>
                    <thead>
                        <tr>
                            <th scope="col" className={cn(sticky, border, "px-1.5 text-left text-sm")}>
                                {t("staffColumn")}
                            </th>
                            {columns.map((col, d) => (
                                <th key={d} scope="col" className={cn(border, "p-0", holiday[d] && holidayBg)}>
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => onToggleHoliday(d)}
                                        aria-pressed={holiday[d]}
                                        aria-label={t("toggleHoliday", { date: col.full })}
                                        title={t("toggleHoliday", { date: col.full })}
                                        className={cn(
                                            "flex w-8 flex-col items-center py-1 leading-tight hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors",
                                            holiday[d] && "text-red-700 dark:text-red-400",
                                        )}
                                    >
                                        <span className="text-sm font-semibold">{col.day}</span>
                                        <span className="text-xs">{col.weekday}</span>
                                    </button>
                                </th>
                            ))}
                            {save.shifts.map(s => (
                                <th key={s.id} scope="col" className={cn(border, "w-9 px-1 text-sm")} title={shiftLabel(s.id)}>
                                    {s.code}
                                </th>
                            ))}
                            <th scope="col" className={cn(border, "w-12 px-1 text-sm")}>
                                {t("offCode")}
                            </th>
                            {save.leaves.length > 0 && (
                                <th scope="col" className={cn(border, "w-9 px-1 text-sm")}>
                                    {t("leaveColumn")}
                                </th>
                            )}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(({ person, cells, locks }, p) => {
                            const offCount = cells.filter(v => v === OFF_ID).length;
                            const leaveCount = cells.filter(v => leaveOf(v)).length;
                            const complete = !cells.includes(null);
                            return (
                                <tr key={person.id}>
                                    <th scope="row" className={cn(sticky, border, "px-1.5 text-left text-base font-medium")}>
                                        {person.name}
                                    </th>
                                    {cells.map((value, d) => {
                                        const flagged = issueCells.has(`${p}-${d}`);
                                        return (
                                            <td
                                                key={d}
                                                className={cn(
                                                    border,
                                                    "p-0",
                                                    flagged
                                                        ? "bg-orange-100 dark:bg-orange-900/40"
                                                        : holiday[d] && holidayBg,
                                                )}
                                            >
                                                <button
                                                    type="button"
                                                    disabled={disabled}
                                                    onClick={() => onPaint(person.id, d)}
                                                    aria-label={t("cellLabel", {
                                                        name: person.name,
                                                        date: columns[d].full,
                                                        value: nameOf(value),
                                                    })}
                                                    className={cn(
                                                        "flex h-9 w-8 items-center justify-center hover:bg-primary-100 dark:hover:bg-primary-900/40 transition-colors",
                                                        value === OFF_ID && "text-neutral-600 dark:text-neutral-400",
                                                        flagged && "text-orange-700 dark:text-orange-300",
                                                        textWidth(codeOf(value)) > 2 && LONG_CODE,
                                                        locks[d] && "font-bold underline decoration-2 underline-offset-4",
                                                    )}
                                                >
                                                    {codeOf(value)}
                                                </button>
                                            </td>
                                        );
                                    })}
                                    {save.shifts.map(s => (
                                        <td key={s.id} className={cn(border, "text-center text-sm font-mono")}>
                                            {cells.filter(v => v === s.id).length}
                                        </td>
                                    ))}
                                    <td
                                        className={cn(
                                            border,
                                            "text-center text-sm font-mono",
                                            complete && offCount !== offTarget[p] && "bg-orange-100 dark:bg-orange-900/40 font-bold",
                                        )}
                                        title={t("offTotalTitle", { actual: offCount, target: offTarget[p] })}
                                    >
                                        {offCount}/{offTarget[p]}
                                    </td>
                                    {save.leaves.length > 0 && (
                                        <td className={cn(border, "text-center text-sm font-mono")} title={t("leaveTotalTitle", { count: leaveCount })}>
                                            {leaveCount}
                                        </td>
                                    )}
                                </tr>
                            );
                        })}
                    </tbody>
                    <tfoot>
                        {save.shifts.map((s, si) => (
                            <tr key={s.id}>
                                <th scope="row" className={cn(sticky, border, "px-1.5 text-left text-sm font-medium")}>
                                    {t("footerCount", { code: s.code })}
                                </th>
                                {columns.map((_, d) => {
                                    const have = rows.filter(r => r.cells[d] === s.id).length;
                                    // 那天還有空格就不標缺人（同 checkRoster）：還沒排之前整列都是橘色，看起來像出了大錯
                                    const short = have < need[d][si] && rows.every(r => r.cells[d] !== null);
                                    return (
                                        <td
                                            key={d}
                                            title={t("footerTitle", { have, need: need[d][si] })}
                                            className={cn(
                                                border,
                                                "text-center text-xs font-mono leading-tight",
                                                short ? "bg-orange-100 dark:bg-orange-900/40 font-bold text-orange-700 dark:text-orange-300" : holiday[d] && holidayBg,
                                            )}
                                        >
                                            {have}
                                            <span className={cn("block", short ? "" : "text-neutral-600 dark:text-neutral-400")}>/{need[d][si]}</span>
                                        </td>
                                    );
                                })}
                                <td colSpan={save.shifts.length + 1 + (save.leaves.length > 0 ? 1 : 0)} className={border} />
                            </tr>
                        ))}
                    </tfoot>
                </table>
            </ScrollFade>
        </div>
    );
}
