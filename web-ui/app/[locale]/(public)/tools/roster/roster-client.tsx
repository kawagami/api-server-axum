import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, Link2, Loader2, Lock, Printer, Sparkles, Undo2, Upload } from "lucide-react";
import Toast, { useToast } from "@/components/toast";
import ConfirmDialog from "@/components/confirm-dialog";
import { taipeiDate } from "@/libs/public-datetime";
import { cn } from "@/libs/cn";
import { PUBLIC_INPUT } from "@/libs/input-styles";
import { checkRoster, createSolver } from "./engine";
import {
    applySolution,
    autoOffTarget,
    buildProblem,
    clearUnlocked,
    dropUnknownValues,
    emptyCount,
    emptySave,
    emptySheet,
    gridOf,
    hasUnfinishedField,
    issueCells,
    lockThrough,
    monthDate,
    monthDays,
    nextMonth,
    OFF_ID,
    paintCell,
    parseSave,
    SAVE_KEY,
    shiftMonth,
    type LeaveDef,
    type RosterSave,
    type Sheet,
} from "./model";
import { buildPrintHtml, printHtml } from "./print";
import RosterGrid from "./roster-grid";
import RosterIssues from "./roster-issues";
import RulesEditor from "./rules-editor";
import { encodeShared, toPrintData, toShared } from "./share";
import StaffEditor from "./staff-editor";
import { ARMED_BTN, CARD, CARD_TITLE, HINT, LABEL, PRIMARY_BTN, SECONDARY_BTN } from "./styles";
import { useArmed } from "./use-armed";

/** 預設三班的名稱走 i18n（存檔裡 name 是空字串），自訂班別用使用者填的名稱 */
const DEFAULT_NAME_KEYS: Record<string, "shiftD" | "shiftE" | "shiftN"> = { D: "shiftD", E: "shiftE", N: "shiftN" };
const UNDO_LIMIT = 30;
/** 每段跑幾次迭代再讓出主執行緒（一段約 10ms，進度條才動得起來） */
const SOLVE_CHUNK = 15_000;

type Translate = ReturnType<typeof useTranslations<"Roster">>;

/** 預設假別：代碼與名稱在建立存檔（或升級舊存檔）時照當下語系寫進去，之後就是使用者的資料 */
function defaultLeaves(t: Translate): LeaveDef[] {
    return [
        { id: "annual", code: t("leaveAnnualCode"), name: t("leaveAnnualName") },
        { id: "sick", code: t("leaveSickCode"), name: t("leaveSickName") },
    ];
}

/**
 * 排班（純前端，後端不參與）。流程：設定人員與班別 → 在表上填預假與固定班 → 自動排班補滿 → 調整、列印。
 * 姓名不送到伺服器：醫院人員名單比較敏感，演算法也不需要伺服器。
 * 起源：這頁是為一位醫院放射師做的（三班輪班、預假、列印貼公告）。
 */
export default function RosterClient() {
    const t = useTranslations("Roster");
    const locale = useLocale();
    const { toast, showToast } = useToast(3500);

    const [save, setSave] = useState<RosterSave | null>(null);
    const [broken, setBroken] = useState(false);
    /** 最近一次存檔沒寫進去（空間滿、瀏覽器擋掉儲存）：不提醒的話，關掉頁面整份班表就沒了 */
    const [saveFailed, setSaveFailed] = useState(false);
    const [undo, setUndo] = useState<{ month: string; sheet: Sheet | undefined }[]>([]);
    const [brush, setBrush] = useState<string | null>(OFF_ID);
    const [progress, setProgress] = useState<number | null>(null);
    /** 設定區開合：只在載入時決定（沒有人員就展開），之後交給使用者；跟著人數變的話加完第一個人就自己收起來 */
    const [setupOpen, setSetupOpen] = useState(false);
    const [pendingImport, setPendingImport] = useState<RosterSave | null>(null);
    /** 產生連結當下的存檔：之後改了任何東西（`save` 換成新物件）面板就自動消失，不會留著過期的連結 */
    const [shared, setShared] = useState<{ url: string; from: RosterSave } | null>(null);
    /** 「從 1 日鎖到」選的日序；null = 預設（排的是本月就是昨天，否則 1 日） */
    const [lockDay, setLockDay] = useState<number | null>(null);
    const [armed, press] = useArmed();
    const fileRef = useRef<HTMLInputElement>(null);
    /** 讀不出來、還沒另存成功的存檔。另存成功前不能寫新表，否則會把它蓋掉 */
    const brokenRaw = useRef<string | null>(null);

    // localStorage 只有 client 讀得到；讀完才知道月份（預設下個月要用台北日期，也不能在 render 期算）
    useEffect(() => {
        let loaded: RosterSave | null = null;
        let raw: string | null = null;
        try {
            raw = localStorage.getItem(SAVE_KEY);
            loaded = raw ? parseSave(JSON.parse(raw), defaultLeaves(t)) : null;
        } catch {
            loaded = null;
        }
        if (raw && !loaded) {
            brokenRaw.current = raw;
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setBroken(true);
        }
        const initial = loaded ?? emptySave(nextMonth(taipeiDate()), defaultLeaves(t));
        setSave(initial);
        setSetupOpen(initial.staff.length === 0);
    }, [t]);

    useEffect(() => {
        if (!save || hasUnfinishedField(save)) return;
        try {
            // 讀不出來的存檔先另存一份，不能直接蓋掉（可能是辛苦排好的表）
            if (brokenRaw.current !== null) {
                localStorage.setItem(`${SAVE_KEY}:broken`, brokenRaw.current);
                brokenRaw.current = null;
            }
            localStorage.setItem(SAVE_KEY, JSON.stringify(save));
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setSaveFailed(false);
        } catch {
            setSaveFailed(true);
        }
    }, [save]);

    // 同時開兩個分頁：另一頁存檔時這頁跟著換成新的，否則這頁下次存檔會把那邊剛填的蓋掉。
    // 復原紀錄是這頁的舊表，退回去一樣會蓋掉，所以清空。內容相同的寫入不觸發 storage，兩頁不會互相觸發下去
    useEffect(() => {
        const onStorage = (e: StorageEvent) => {
            if (e.key !== SAVE_KEY || !e.newValue) return;
            try {
                const other = parseSave(JSON.parse(e.newValue), defaultLeaves(t));
                if (!other) return;
                setSave(other);
                setUndo([]);
            } catch {
                // 讀不懂就維持這頁的內容
            }
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, [t]);

    const month = save?.month ?? "2000-01";
    const sheet = save?.sheets[month];
    const days = monthDays(month);

    const problem = useMemo(() => (save ? buildProblem(save, sheet) : null), [save, sheet]);
    const grid = useMemo(() => (save ? gridOf(save, sheet) : []), [save, sheet]);
    const issues = useMemo(() => (problem ? checkRoster(problem, grid) : []), [problem, grid]);
    const flagged = useMemo(() => issueCells(issues), [issues]);

    const update = useCallback((fn: (s: RosterSave) => RosterSave) => setSave(prev => (prev ? fn(prev) : prev)), []);

    /** 改這個月的表（會進復原紀錄） */
    const changeSheet = (fn: (s: Sheet) => Sheet) => {
        if (!save) return;
        setUndo(list => [...list.slice(-(UNDO_LIMIT - 1)), { month, sheet }]);
        update(s => ({ ...s, sheets: { ...s.sheets, [s.month]: fn(s.sheets[s.month] ?? emptySheet()) } }));
    };

    const undoLast = () => {
        const last = undo[undo.length - 1];
        if (!last) return;
        setUndo(list => list.slice(0, -1));
        update(s => {
            const sheets = { ...s.sheets };
            if (last.sheet) sheets[last.month] = dropUnknownValues(s, last.sheet);
            else delete sheets[last.month];
            return { ...s, month: last.month, sheets };
        });
    };

    const shiftLabel = useCallback(
        (id: string) => {
            const shift = save?.shifts.find(s => s.id === id);
            if (!shift) return id;
            if (shift.name) return shift.name;
            const key = DEFAULT_NAME_KEYS[id];
            return key ? t(key) : shift.code;
        },
        [save?.shifts, t],
    );

    const dateFormat = useMemo(
        () => new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", timeZone: "UTC" }),
        [locale],
    );
    const dateLabel = (day: number) => dateFormat.format(monthDate(month, day));
    const monthLabel = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(monthDate(month, 0));

    if (!save || !problem) {
        return (
            <div className="flex justify-center py-12" aria-busy="true">
                <Loader2 className="animate-spin text-primary-700 dark:text-primary-400" size={32} />
            </div>
        );
    }

    const solving = progress !== null;
    // 拿著的筆可能剛被刪掉（移除班別／假別、讀取備份、另一個分頁改了設定），照填會留下鎖定的「?」
    const activeBrush =
        brush === null || save.shifts.some(s => s.id === brush) || save.leaves.some(l => l.id === brush) ? brush : OFF_ID;
    const empty = emptyCount(grid);
    const autoOff = autoOffTarget(sheet, month);

    const solve = async () => {
        if (!save.staff.length) {
            showToast("error", t("needStaff"));
            return;
        }
        // 用按下當時的設定排：排的期間畫面鎖住，不會有人改到一半
        const snapshot = save;
        const base = sheet ?? emptySheet();
        const solver = createSolver(buildProblem(snapshot, base), (Date.now() ^ Math.floor(Math.random() * 2 ** 31)) >>> 0);
        setProgress(0);
        while (!solver.run(SOLVE_CHUNK)) {
            setProgress(solver.progress());
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        const next = applySolution(snapshot, base, solver.best());
        setUndo(list => [...list.slice(-(UNDO_LIMIT - 1)), { month: snapshot.month, sheet }]);
        update(s => ({ ...s, sheets: { ...s.sheets, [snapshot.month]: next } }));
        setProgress(null);
        const left = checkRoster(buildProblem(snapshot, next), gridOf(snapshot, next));
        showToast(left.length ? "error" : "success", left.length ? t("solvedWithIssues") : t("solvedOk"));
    };

    const paint = (staffId: string, day: number) => changeSheet(s => paintCell(s, staffId, day, days, activeBrush));

    const today = taipeiDate();
    const lastLockDay = Math.min(
        days - 1,
        lockDay ?? (today.startsWith(`${month}-`) ? Math.max(0, Number(today.slice(8)) - 2) : 0),
    );

    const lockDays = () => {
        const { sheet: next, count } = lockThrough(sheet ?? emptySheet(), save.staff.map(p => p.id), lastLockDay, days);
        if (!count) {
            showToast("error", t("lockNothing"));
            return;
        }
        changeSheet(() => next);
        showToast("success", t("lockDone", { count }));
    };

    const toggleHoliday = (day: number) =>
        changeSheet(s => ({ ...s, holidays: { ...s.holidays, [String(day)]: !problem.holiday[day] } }));

    const sharedNow = () =>
        toShared(save, sheet, {
            staff: save.staff.map(p => p.name),
            shift: shiftLabel,
            offCode: t("offCode"),
            offName: t("offName"),
        });

    const print = () => {
        const html = buildPrintHtml(
            toPrintData(sharedNow(), {
                lang: locale,
                heading: [save.title.trim(), t("printTitle", { month: monthLabel })].filter(Boolean).join(" "),
                staffHeader: t("staffColumn"),
                leaveHeader: t("leaveColumn"),
                footerLabel: code => t("footerCount", { code }),
            }),
        );
        if (!printHtml(html)) showToast("error", t("printFailed"));
    };

    const share = async () => {
        let hash: string;
        try {
            hash = await encodeShared(sharedNow());
        } catch {
            // 沒有 CompressionStream 的舊瀏覽器（Safari 16.4 以前）
            showToast("error", t("shareFailed"));
            return;
        }
        const url = `${location.origin}${location.pathname.replace(/\/+$/, "")}/view#${hash}`;
        setShared({ url, from: save });
        await copyLink(url);
    };

    const copyLink = async (url: string) => {
        try {
            await navigator.clipboard.writeText(url);
            showToast("success", t("shareCopied"));
        } catch {
            // 沒權限或非安全來源：面板上的網址仍可自己選取複製
            showToast("error", t("shareCopyFailed"));
        }
    };

    const exportBackup = () => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(save, null, 1)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = `roster-${taipeiDate()}.json`;
        link.click();
        URL.revokeObjectURL(url);
    };

    const readBackup = async (file: File | undefined) => {
        if (!file) return;
        try {
            const parsed = parseSave(JSON.parse(await file.text()), defaultLeaves(t));
            if (!parsed) throw new Error("invalid");
            setPendingImport(parsed);
        } catch {
            showToast("error", t("importFailed"));
        } finally {
            if (fileRef.current) fileRef.current.value = "";
        }
    };

    return (
        <>
            {broken && (
                <p role="alert" className="rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20 p-3 text-base text-orange-700 dark:text-orange-300">
                    {t("saveBroken")}
                </p>
            )}

            {/* 釘在畫面上方：通常是捲到班表填格子時才發生，放在頁首會看不到 */}
            {saveFailed && (
                <div
                    role="alert"
                    className="sticky top-20 z-20 flex flex-wrap items-center gap-3 rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950 p-3 text-base text-orange-700 dark:text-orange-300 shadow-md"
                >
                    <p className="min-w-0 flex-1 basis-64">{t("saveFailed")}</p>
                    <button type="button" onClick={exportBackup} className={SECONDARY_BTN}>
                        <Download size={18} /> {t("exportBackup")}
                    </button>
                </div>
            )}

            <fieldset disabled={solving} className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0">
                <details open={setupOpen} onToggle={e => setSetupOpen(e.currentTarget.open)} className={CARD}>
                    <summary className={cn(CARD_TITLE, "cursor-pointer")}>
                        {t("setupHeading")}
                        <span className="ml-2 text-sm font-normal text-neutral-500 dark:text-neutral-400">
                            {t("setupSummary", { staff: save.staff.length, shifts: save.shifts.length })}
                        </span>
                    </summary>
                    <div className="mt-4 flex flex-col gap-8">
                        <StaffEditor
                            save={save}
                            update={update}
                            shiftLabel={shiftLabel}
                            offTargetFor={save.offDefault ?? autoOff}
                            onError={message => showToast("error", message)}
                            onAdded={count => showToast("success", t("addedStaff", { count }))}
                        />
                        <RulesEditor save={save} update={update} shiftLabel={shiftLabel} autoOff={autoOff} />
                    </div>
                </details>

                <section className={cn(CARD, "flex flex-col gap-4")}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className={CARD_TITLE}>{t("gridHeading")}</h2>
                        <div className="flex items-center gap-1" role="group" aria-label={t("monthLabel")}>
                            <button
                                type="button"
                                aria-label={t("prevMonth")}
                                onClick={() => update(s => ({ ...s, month: shiftMonth(s.month, -1) }))}
                                className="rounded-lg p-2 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors"
                            >
                                <ChevronLeft size={24} />
                            </button>
                            <span className="min-w-32 text-center text-lg font-semibold" aria-live="polite">
                                {monthLabel}
                            </span>
                            <button
                                type="button"
                                aria-label={t("nextMonth")}
                                onClick={() => update(s => ({ ...s, month: shiftMonth(s.month, 1) }))}
                                className="rounded-lg p-2 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors"
                            >
                                <ChevronRight size={24} />
                            </button>
                        </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => void solve()} className={PRIMARY_BTN}>
                            {solving ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
                            {solving ? t("solving", { percent: Math.round((progress ?? 0) * 100) }) : t("solve")}
                        </button>
                        <button type="button" onClick={undoLast} disabled={!undo.length} className={SECONDARY_BTN}>
                            <Undo2 size={18} /> {t("undo")}
                        </button>
                        <button type="button" onClick={print} disabled={!save.staff.length} className={SECONDARY_BTN}>
                            <Printer size={18} /> {t("print")}
                        </button>
                        <button type="button" onClick={() => void share()} disabled={!save.staff.length} className={SECONDARY_BTN}>
                            <Link2 size={18} /> {t("share")}
                        </button>
                        <button
                            type="button"
                            onClick={() => changeSheet(s => clearUnlocked(s, save.staff.map(p => p.id), days))}
                            className={SECONDARY_BTN}
                        >
                            {t("clearAuto")}
                        </button>
                        <button
                            type="button"
                            onClick={() => press("clearAll", () => changeSheet(s => ({ ...emptySheet(), holidays: s.holidays })))}
                            className={armed === "clearAll" ? ARMED_BTN : SECONDARY_BTN}
                        >
                            {armed === "clearAll" ? t("clearAllConfirm") : t("clearAll")}
                        </button>
                    </div>
                    <p className={HINT}>{t("solveHint")}</p>

                    {save.staff.length > 0 && (
                        <div className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                                <label htmlFor="roster-lock-day" className="text-base">
                                    {t("lockFrom")}
                                </label>
                                <select
                                    id="roster-lock-day"
                                    value={lastLockDay}
                                    onChange={e => setLockDay(Number(e.target.value))}
                                    className={cn(PUBLIC_INPUT, "min-h-11")}
                                >
                                    {Array.from({ length: days }, (_, d) => (
                                        <option key={d} value={d}>
                                            {dateLabel(d)}
                                        </option>
                                    ))}
                                </select>
                                <button type="button" onClick={lockDays} className={SECONDARY_BTN}>
                                    <Lock size={18} /> {t("lockApply")}
                                </button>
                            </div>
                            <p className={HINT}>{t("lockHint")}</p>
                        </div>
                    )}

                    {shared?.from === save && (
                        <div className="flex flex-col gap-2 rounded-lg border border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-900/20 p-3">
                            <label htmlFor="roster-share-url" className={LABEL}>
                                {t("shareLinkLabel")}
                            </label>
                            <div className="flex flex-wrap gap-2">
                                {/* 手機上網址框自己一行：跟按鈕擠同一行會被壓到只剩「http://」 */}
                                <input
                                    id="roster-share-url"
                                    readOnly
                                    value={shared.url}
                                    onFocus={e => e.currentTarget.select()}
                                    className="w-full sm:w-auto sm:min-w-0 sm:flex-1 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 px-3 py-2 text-sm font-mono"
                                />
                                <button type="button" onClick={() => void copyLink(shared.url)} className={SECONDARY_BTN}>
                                    <Copy size={18} /> {t("shareCopy")}
                                </button>
                                <a href={shared.url} target="_blank" rel="noopener" className={SECONDARY_BTN}>
                                    <ExternalLink size={18} /> {t("shareOpen")}
                                </a>
                            </div>
                            {/* 淺綠底上 HINT 的 neutral-500 只有 4.47:1，這裡加深一階 */}
                            <p className="text-sm text-neutral-600 dark:text-neutral-400">{t("shareHint")}</p>
                        </div>
                    )}

                    {save.staff.length === 0 ? (
                        <p className="text-base">{t("needStaff")}</p>
                    ) : (
                        <>
                            <RosterGrid
                                save={save}
                                sheet={sheet}
                                problem={problem}
                                brush={activeBrush}
                                onBrush={setBrush}
                                onPaint={paint}
                                onToggleHoliday={toggleHoliday}
                                shiftLabel={shiftLabel}
                                issueCells={flagged}
                                disabled={solving}
                            />
                            <RosterIssues
                                issues={issues}
                                emptyCount={empty}
                                names={save.staff.map(p => p.name)}
                                dateLabel={dateLabel}
                                shiftLabel={index => shiftLabel(save.shifts[index]?.id ?? "")}
                            />
                        </>
                    )}
                </section>

                <section className={cn(CARD, "flex flex-col gap-3")}>
                    <h2 className={CARD_TITLE}>{t("backupHeading")}</h2>
                    <p className={HINT}>{t("backupHint")}</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={exportBackup} className={SECONDARY_BTN}>
                            <Download size={18} /> {t("exportBackup")}
                        </button>
                        <button type="button" onClick={() => fileRef.current?.click()} className={SECONDARY_BTN}>
                            <Upload size={18} /> {t("importBackup")}
                        </button>
                        <input
                            ref={fileRef}
                            type="file"
                            accept="application/json,.json"
                            className="hidden"
                            onChange={e => void readBackup(e.target.files?.[0])}
                        />
                    </div>
                </section>
            </fieldset>

            {pendingImport && (
                <ConfirmDialog
                    title={t("importConfirmTitle")}
                    surface="public"
                    tone="primary"
                    confirmLabel={t("importConfirm")}
                    cancelLabel={t("cancel")}
                    onClose={() => setPendingImport(null)}
                    onConfirm={() => {
                        setSave(pendingImport);
                        setUndo([]);
                        setPendingImport(null);
                        setBroken(false);
                        showToast("success", t("imported"));
                    }}
                >
                    {t("importConfirmBody", { staff: pendingImport.staff.length, months: Object.keys(pendingImport.sheets).length })}
                </ConfirmDialog>
            )}

            <Toast toast={toast} />
        </>
    );
}
