"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Plus, Pencil, Trash2, BarChart2, Loader2 } from "lucide-react";
import { deletePortfolio, postPortfolio, putPortfolio } from "@/api/portfolio.actions";
import { callAction, type ActionResult } from "@/libs/api-error";
import PortfolioForm from "./portfolio-form";
import StockHistoryTable from "./stock-history-table";
import PeriodTabs from "./period-tabs";
import { formatInt, formatSignedInt, formatSignedPct } from "@/libs/format-number";
import type { PortfolioSummaryEntry, PortfolioEntryInput, PeriodKey } from "@/types";

interface Props {
    initialEntries: PortfolioSummaryEntry[];
}

type Mode =
    | { type: 'list' }
    | { type: 'add' }
    | { type: 'edit'; entry: PortfolioSummaryEntry }
    | { type: 'history'; entry: PortfolioSummaryEntry };

function SummaryCard({ label, value, sub, colored, positive }: {
    label: string;
    value: string;
    sub?: string;
    colored?: boolean;
    positive?: boolean;
}) {
    return (
        <div className="bg-white dark:bg-neutral-800 rounded-xl px-4 py-3 shadow-sm border dark:border-neutral-700">
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mb-1">{label}</p>
            <p className={`font-semibold text-lg ${colored ? (positive ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400') : ''}`}>
                {value}
                {sub && <span className="font-normal text-xs ml-1">{sub}</span>}
            </p>
        </div>
    );
}

const PERIODS: PeriodKey[] = ['day', 'week', 'month'];

export default function PortfolioClient({ initialEntries }: Props) {
    const t = useTranslations('Portfolio');
    const locale = useLocale();
    const router = useRouter();
    const [entries, setEntries] = useState<PortfolioSummaryEntry[]>(initialEntries);
    const [mode, setMode] = useState<Mode>({ type: 'list' });
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [refreshing, startRefresh] = useTransition();
    const [deleteError, setDeleteError] = useState(false);
    const [period, setPeriod] = useState<PeriodKey>('day');

    // router.refresh() 後同步新 props（adjust-state-during-render 模式，取代 useEffect）
    const [prevInitialEntries, setPrevInitialEntries] = useState(initialEntries);
    if (prevInitialEntries !== initialEntries) {
        setPrevInitialEntries(initialEntries);
        setEntries(initialEntries);
    }

    async function save(run: () => Promise<ActionResult<unknown>>): Promise<ActionResult<unknown>> {
        const res = await callAction(run);
        if (res.ok) {
            // 表單跟著重抓的清單一起收：先關的話，清單還是舊的，看不出存進去了沒
            startRefresh(() => {
                router.refresh();
                setMode({ type: 'list' });
            });
        }
        return res;
    }

    const handleAdd = (input: PortfolioEntryInput) => save(() => postPortfolio(input));
    const handleEdit = (entry: PortfolioSummaryEntry, input: PortfolioEntryInput) =>
        save(() => putPortfolio(entry.id, input));

    // 刪除要按兩次：第一次只上膛（圖示換成紅底「再按一次刪除」），3 秒沒再按自動取消。
    // 不用 window.confirm —— 瀏覽器停用原生對話框時它直接回 false，按刪除完全沒反應
    const [armedDelete, setArmedDelete] = useState<string | null>(null);
    useEffect(() => {
        if (!armedDelete) return;
        const timer = setTimeout(() => setArmedDelete(null), 3000);
        return () => clearTimeout(timer);
    }, [armedDelete]);

    async function handleDelete(id: string) {
        if (armedDelete !== id) {
            setArmedDelete(id);
            return;
        }
        setArmedDelete(null);
        setDeleteError(false);
        setDeletingId(id);
        // 失敗要接：不接的話刪不掉時畫面毫無反應，只在 console 留一筆未處理的 rejection
        const res = await callAction(() => deletePortfolio(id));
        setDeletingId(null);
        if (!res.ok) {
            setDeleteError(true);
            return;
        }
        setEntries(prev => prev.filter(e => e.id !== id));
        router.refresh();
    }

    // Summary totals
    const totalCost = entries.reduce((s, e) => s + e.cost_per_share * e.shares, 0);
    const pricedEntries = entries.filter(e => e.current_value !== null);
    const totalValue = pricedEntries.reduce((s, e) => s + (e.current_value ?? 0), 0);
    const totalPnl = pricedEntries.reduce((s, e) => s + (e.pnl ?? 0), 0);
    const totalPnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : 0;
    const hasPrices = pricedEntries.length > 0;

    // 期間增減：只加總該期間拿得到基準日的持股（新加入的持股沒有一週/一月前的行情）。
    // 百分比的分母是「這些持股在基準日的市值」而不是總成本 —— 問的是「這段期間漲跌幾 %」，
    // 用成本當分母算出來的是別的東西。
    const periodEntries = entries.filter(e => e.changes[period] !== null);
    const totalChange = periodEntries.reduce((s, e) => s + (e.changes[period]?.value_change ?? 0), 0);
    const baseValue = periodEntries.reduce((s, e) => s + (e.changes[period]?.base_close ?? 0) * e.shares, 0);
    const totalChangePct = baseValue > 0 ? (totalChange / baseValue) * 100 : 0;
    const hasChange = periodEntries.length > 0;
    // 有持股缺這個期間的基準日 → 這不是整個投組的增減，要標出來
    const changePartial = hasChange && periodEntries.length < entries.length;

    return (
        <div className="flex flex-col gap-4">
            {/* Summary bar */}
            {entries.length > 0 && (
                <>
                <div className="flex justify-end">
                    <PeriodTabs options={PERIODS} value={period} onChange={setPeriod} label={p => t(`period.${p}`)} />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-2">
                    <SummaryCard
                        label={t('totalCost')}
                        value={formatInt(totalCost, locale)}
                    />
                    <SummaryCard
                        label={t('currentValue')}
                        value={hasPrices ? formatInt(totalValue, locale) : '-'}
                    />
                    <SummaryCard
                        label={t('pnl')}
                        value={hasPrices ? formatSignedInt(totalPnl, locale) : '-'}
                        colored={hasPrices}
                        positive={totalPnl >= 0}
                    />
                    <SummaryCard
                        label={t('pnlPercent')}
                        value={hasPrices ? formatSignedPct(totalPnlPct) : '-'}
                        colored={hasPrices}
                        positive={totalPnlPct >= 0}
                    />
                    <SummaryCard
                        label={`${t(`period.${period}`)}${changePartial ? t('partialSuffix') : ''}`}
                        value={hasChange ? formatSignedInt(totalChange, locale) : '-'}
                        sub={hasChange ? `(${formatSignedPct(totalChangePct)})` : undefined}
                        colored={hasChange}
                        positive={totalChange >= 0}
                    />
                </div>
                </>
            )}

            {/* Add button */}
            {mode.type === 'list' && (
                <div className="flex justify-end">
                    <button
                        onClick={() => setMode({ type: 'add' })}
                        className="flex items-center gap-2 px-4 py-2 rounded-sm bg-primary-700 text-white hover:bg-primary-800 text-sm"
                    >
                        <Plus size={16} />
                        {t('addEntry')}
                    </button>
                </div>
            )}

            {/* Add form */}
            {mode.type === 'add' && (
                <div className="bg-white dark:bg-neutral-800 rounded-xl p-5 shadow-sm border dark:border-neutral-700">
                    <h2 className="font-semibold mb-4">{t('addEntry')}</h2>
                    <PortfolioForm
                        onSave={handleAdd}
                        refreshing={refreshing}
                        onCancel={() => setMode({ type: 'list' })}
                    />
                </div>
            )}

            {/* Edit form */}
            {mode.type === 'edit' && (
                <div className="bg-white dark:bg-neutral-800 rounded-xl p-5 shadow-sm border dark:border-neutral-700">
                    <h2 className="font-semibold mb-4">{t('editEntry')}</h2>
                    <PortfolioForm
                        initial={mode.entry}
                        onSave={input => handleEdit(mode.entry, input)}
                        refreshing={refreshing}
                        onCancel={() => setMode({ type: 'list' })}
                    />
                </div>
            )}

            {deleteError && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t('errorDelete')}</p>
            )}

            {/* Entry list */}
            {entries.length === 0 && mode.type === 'list' ? (
                <p className="text-center text-neutral-500 dark:text-neutral-400 py-12">{t('noEntries')}</p>
            ) : (
                <div className="flex flex-col gap-3">
                    {entries.map(entry => {
                        const hasPnl = entry.pnl !== null;
                        return (
                            <div
                                key={entry.id}
                                className="bg-white dark:bg-neutral-800 rounded-xl px-5 py-4 shadow-sm border dark:border-neutral-700 flex items-center justify-between gap-4"
                            >
                                <div className="flex flex-col gap-1 min-w-0 flex-1">
                                    {/* Stock code + name */}
                                    <div className="flex items-baseline gap-2">
                                        <span className="font-bold text-lg">{entry.stock_code}</span>
                                        {entry.stock_name && (
                                            <span className="text-sm text-neutral-500 dark:text-neutral-400">{entry.stock_name}</span>
                                        )}
                                    </div>
                                    {/* Meta */}
                                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                                        {entry.buy_date} · {t('sharesCount', { count: formatInt(entry.shares, locale) })} · @{entry.cost_per_share}
                                    </span>
                                    {/* P&L */}
                                    {/* flex-wrap：手機上卡片窄，損益數字會被擠出卡片右緣 */}
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-sm">
                                        {hasPnl ? (
                                            <>
                                                <span className="text-neutral-500 dark:text-neutral-400">
                                                    {t('currentPriceValue', { price: entry.current_price?.toFixed(2) ?? '' })}
                                                </span>
                                                {(() => {
                                                    const c = entry.changes[period];
                                                    if (!c) return null;
                                                    return (
                                                        <span className={`text-xs ${c.change >= 0 ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
                                                            {t(`period.${period}`)} {c.change >= 0 ? '+' : ''}{c.change.toFixed(2)}
                                                            <span className="ml-1">({formatSignedPct(c.change_pct)})</span>
                                                        </span>
                                                    );
                                                })()}
                                                <span className={`font-semibold ${entry.pnl! >= 0 ? 'text-red-600 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
                                                    {formatSignedInt(entry.pnl!, locale)}
                                                    <span className="font-normal ml-1 text-xs">
                                                        ({entry.pnl_pct! >= 0 ? '+' : ''}{entry.pnl_pct!.toFixed(2)}%)
                                                    </span>
                                                </span>
                                            </>
                                        ) : (
                                            <span className="text-neutral-500 dark:text-neutral-400 text-xs">{t('noPriceData')}</span>
                                        )}
                                    </div>
                                </div>

                                {/* Actions */}
                                <div className="flex items-center gap-2 shrink-0">
                                    <button
                                        onClick={() => setMode({ type: 'history', entry })}
                                        title={t('viewHistory')}
                                        aria-label={t('viewHistory')}
                                        className="p-2 rounded-sm hover:bg-neutral-100 dark:hover:bg-neutral-700 text-primary-500"
                                    >
                                        <BarChart2 size={16} />
                                    </button>
                                    <button
                                        onClick={() => setMode({ type: 'edit', entry })}
                                        title={t('editEntry')}
                                        aria-label={t('editEntry')}
                                        className="p-2 rounded-sm hover:bg-neutral-100 dark:hover:bg-neutral-700"
                                    >
                                        <Pencil size={16} />
                                    </button>
                                    <button
                                        onClick={() => handleDelete(entry.id)}
                                        disabled={deletingId !== null}
                                        aria-busy={deletingId === entry.id || undefined}
                                        title={armedDelete === entry.id ? t('deleteConfirm') : t('deleteEntry')}
                                        aria-label={armedDelete === entry.id ? t('deleteConfirm') : t('deleteEntry')}
                                        className={`flex items-center gap-1 p-2 rounded-sm disabled:opacity-50 ${armedDelete === entry.id ? 'bg-red-500 text-white text-xs' : 'hover:bg-neutral-100 dark:hover:bg-neutral-700 text-red-600 dark:text-red-400'}`}
                                    >
                                        {deletingId === entry.id ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
                                        {armedDelete === entry.id && t('deleteConfirm')}
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* History modal */}
            {mode.type === 'history' && (
                <StockHistoryTable
                    entry={mode.entry}
                    period={period}
                    onClose={() => setMode({ type: 'list' })}
                />
            )}
        </div>
    );
}
