import { useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { Loader2, Printer } from "lucide-react";
import { Link } from "@/i18n/navigation";
import PageTitle from "@/components/page-title";
import ScrollFade from "@/components/scroll-fade";
import Toast, { useToast } from "@/components/toast";
import { cn } from "@/libs/cn";
import { monthDate } from "../model";
import { buildPrintHtml, printHtml, textWidth } from "../print";
import { decodeShared, toPrintData, type SharedRoster } from "../share";
import { CARD, LONG_CODE, PRIMARY_BTN, SECONDARY_BTN } from "../styles";

type State = { status: "loading" } | { status: "invalid" } | { status: "ok"; data: SharedRoster };

const border = "border border-neutral-200 dark:border-neutral-700";
const sticky = "sticky left-0 z-10 bg-white dark:bg-neutral-800 whitespace-nowrap";
const holidayBg = "bg-neutral-100 dark:bg-neutral-900/60";
/**
 * 格子寬度放在內層 div，不放 td：td 的 width 只是建議值，表格在窄容器裡會把欄位壓到比字還窄
 * （手機上「Off」擠進隔壁格）。內層固定寬，表格才會撐開、交給 ScrollFade 橫捲。編輯頁的格子是固定寬的按鈕，同理。
 */
const CELL = "flex w-8 items-center justify-center";
const TOTAL = "flex min-w-9 items-center justify-center px-1";

/**
 * 分享連結的唯讀班表（`/tools/roster/view#2.…`，舊連結的 `1.` 也讀）。資料只在 hash 裡，所以整頁在 client 讀；
 * 換語系時 LocaleSwitcher 會帶著 hash 走。表格內容與列印共用 `toPrintData`。
 */
export default function SharedView() {
    const t = useTranslations("Roster");
    const locale = useLocale();
    const { toast, showToast } = useToast(3500);
    const [state, setState] = useState<State>({ status: "loading" });

    useEffect(() => {
        let latest = 0;
        const load = () => {
            const id = ++latest;
            void decodeShared(location.hash).then(data => {
                if (id === latest) setState(data ? { status: "ok", data } : { status: "invalid" });
            });
        };
        load();
        window.addEventListener("hashchange", load);
        return () => {
            latest = -1;
            window.removeEventListener("hashchange", load);
        };
    }, []);

    const view = useMemo(() => {
        if (state.status !== "ok") return null;
        const { data } = state;
        const month = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", timeZone: "UTC" }).format(monthDate(data.month, 0));
        return toPrintData(data, {
            lang: locale,
            heading: [data.title, t("printTitle", { month })].filter(Boolean).join(" "),
            staffHeader: t("staffColumn"),
            leaveHeader: t("leaveColumn"),
            footerLabel: code => t("footerCount", { code }),
        });
    }, [state, locale, t]);

    const makeOwn = (
        <Link href="/tools/roster" className={SECONDARY_BTN}>
            {t("viewMakeOwn")}
        </Link>
    );

    if (state.status === "loading") {
        return (
            <div className="flex justify-center py-12" aria-busy="true">
                <Loader2 className="animate-spin text-primary-700 dark:text-primary-400" size={32} />
            </div>
        );
    }

    if (!view || state.status !== "ok") {
        return (
            <>
                <PageTitle title={t("viewTitle")} />
                <section className={cn(CARD, "flex flex-col items-start gap-4")}>
                    <p className="text-base">{t("viewInvalid")}</p>
                    {makeOwn}
                </section>
            </>
        );
    }

    const offCode = state.data.off.code;

    return (
        <>
            <PageTitle
                title={view.title}
                description={t("viewSnapshot")}
                actions={
                    <>
                        <button
                            type="button"
                            onClick={() => {
                                if (!printHtml(buildPrintHtml(view))) showToast("error", t("printFailed"));
                            }}
                            className={PRIMARY_BTN}
                        >
                            <Printer size={18} /> {t("print")}
                        </button>
                        {makeOwn}
                    </>
                }
            />

            <section className={cn(CARD, "flex flex-col gap-3")}>
                <ScrollFade>
                    <table className="border-collapse text-base">
                        <caption className="sr-only">{view.title}</caption>
                        <thead>
                            <tr>
                                <th scope="col" className={cn(sticky, border, "px-1.5 text-left text-sm")}>
                                    {view.staffHeader}
                                </th>
                                {view.columns.map((col, d) => (
                                    <th
                                        key={d}
                                        scope="col"
                                        className={cn(border, "p-0", col.holiday && cn(holidayBg, "text-red-700 dark:text-red-400"))}
                                    >
                                        <div className={cn(CELL, "flex-col py-1 leading-tight")}>
                                            <span className="text-sm font-semibold">{col.day}</span>
                                            <span className="text-xs">{col.weekday}</span>
                                        </div>
                                    </th>
                                ))}
                                {view.totalHeaders.map((h, i) => (
                                    <th key={i} scope="col" className={cn(border, "p-0 text-sm")}>
                                        <div className={TOTAL}>{h}</div>
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {view.rows.map((row, p) => (
                                <tr key={p}>
                                    <th scope="row" className={cn(sticky, border, "px-1.5 text-left text-base font-medium")}>
                                        {row.name}
                                    </th>
                                    {row.cells.map((cell, d) => (
                                        <td
                                            key={d}
                                            className={cn(
                                                border,
                                                "p-0",
                                                cell === offCode && "text-neutral-600 dark:text-neutral-400",
                                                view.columns[d].holiday && holidayBg,
                                            )}
                                        >
                                            <div className={cn(CELL, "h-9", textWidth(cell) > 2 && LONG_CODE)}>{cell}</div>
                                        </td>
                                    ))}
                                    {row.totals.map((total, i) => (
                                        <td key={i} className={cn(border, "p-0 text-sm font-mono")}>
                                            <div className={TOTAL}>{total}</div>
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                        <tfoot>
                            {view.footer.map((row, i) => (
                                <tr key={i}>
                                    <th scope="row" className={cn(sticky, border, "px-1.5 text-left text-sm font-medium")}>
                                        {row.label}
                                    </th>
                                    {row.cells.map((cell, d) => (
                                        <td key={d} className={cn(border, "p-0 text-xs font-mono", view.columns[d].holiday && holidayBg)}>
                                            <div className={CELL}>{cell}</div>
                                        </td>
                                    ))}
                                    <td colSpan={view.totalHeaders.length} className={border} />
                                </tr>
                            ))}
                        </tfoot>
                    </table>
                </ScrollFade>
                <p className="text-sm text-neutral-700 dark:text-neutral-300">{view.legend}</p>
            </section>

            <Toast toast={toast} />
        </>
    );
}
