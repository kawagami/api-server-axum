"use client";

// 單字闖關的附加機制:速度計時條、道具列、回頭再考標記、本局錯字回顧、每日挑戰卡。

import type { VocabAssistKind, VocabDaily, VocabQuestionKind } from "@/types";
import { CalendarDays, Check, Loader2, RotateCcw, Scissors, Share2, SkipForward, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { cjkPunct } from "@/libs/cjk-punct";
import { MAX_ITEMS, SPEED_WINDOW_MS } from "./config";
import type { MissedWord } from "./model";
import type { DailyRecord } from "./prefs";
import { SpeakButton, type T, fmtTime } from "./ui";

/** 快答計時條:題目出現起縮短,縮完就沒有速度加成。key 換題重播。
 *  作答後只隱藏不拿掉:拿掉的話整張卡會往上跳一格 */
export function SpeedBar({ kind, hidden, t }: { kind: VocabQuestionKind; hidden: boolean; t: T }) {
    const ms = kind === "spelling" ? SPEED_WINDOW_MS.spelling : SPEED_WINDOW_MS.choice;
    return (
        <div className={`flex items-center gap-1.5 ${hidden ? "invisible" : ""}`} title={t("speedHint")}>
            <Zap size={12} aria-hidden className="shrink-0 text-amber-500" />
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-amber-100 dark:bg-amber-950" aria-hidden>
                <div className="fx-speed h-full rounded-full bg-amber-400" style={{ animationDuration: `${ms}ms` }} />
            </div>
        </div>
    );
}

/** 回頭再考的題目標記 */
export function RevengeBadge({ t }: { t: T }) {
    return (
        <span className="mx-auto flex w-fit items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-950 dark:text-amber-300">
            <RotateCcw size={13} aria-hidden />{t("revengeBadge")}
        </span>
    );
}

/** 道具列:持有數 + 刪去兩個 / 跳過 */
export function ItemBar({ items, canFifty, disabled, using, onFifty, onSkip, t }: {
    items: number; canFifty: boolean; disabled: boolean;
    /** 正在等伺服器的道具 */
    using: VocabAssistKind | null;
    onFifty: () => void; onSkip: () => void; t: T;
}) {
    const btn = "flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 border-neutral-200 dark:border-neutral-600 enabled:hover:border-primary-400 enabled:hover:text-primary-700 dark:enabled:hover:text-primary-400";
    return (
        <div className="flex flex-wrap items-center justify-center gap-2">
            <span className="flex items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400" title={t("itemsHint")}>
                {t("itemsLabel")}
                <span className="flex gap-0.5" role="img" aria-label={t("itemsCount", { count: items })}>
                    {Array.from({ length: MAX_ITEMS }, (_, i) => (
                        <span key={i} aria-hidden
                            className={`h-2.5 w-2.5 rounded-full ${i < items ? "bg-amber-400" : "bg-neutral-200 dark:bg-neutral-600"}`} />
                    ))}
                </span>
            </span>
            <button type="button" onClick={onFifty} disabled={disabled || items <= 0 || !canFifty} className={btn}>
                {using === "fifty" ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Scissors size={14} aria-hidden />}{t("itemFifty")}
            </button>
            <button type="button" onClick={onSkip} disabled={disabled || items <= 0} className={btn}>
                {using === "skip" ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <SkipForward size={14} aria-hidden />}{t("itemSkip")}
            </button>
        </div>
    );
}

/** 結算卡下的本局錯字回顧 */
export function MissedWordsCard({ missed, ja, canTts, onSpeak, t }: {
    missed: MissedWord[]; ja: boolean; canTts: boolean; onSpeak: (text: string) => void; t: T;
}) {
    return (
        <div className="bg-white dark:bg-neutral-800 rounded-xl p-6 shadow-sm flex flex-col gap-3">
            <h2 className="font-bold">{t("missedTitle", { count: missed.length })}</h2>
            {missed.length === 0 ? (
                <p className="text-sm text-neutral-500 dark:text-neutral-400">{t("missedNone")}</p>
            ) : (
                <ul className="flex flex-col divide-y divide-neutral-100 dark:divide-neutral-700">
                    {missed.map(m => (
                        <li key={m.word} className="flex items-center gap-2 py-2">
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                    <span className={`font-semibold ${ja ? "font-ja" : ""}`} lang={ja ? "ja" : "en"}>{m.word}</span>
                                    {ja && m.reading && m.reading !== m.word && (
                                        <span className="text-sm text-neutral-500 dark:text-neutral-400 font-ja" lang="ja">{m.reading}</span>
                                    )}
                                </div>
                                {m.meaning && <p className="text-sm text-neutral-600 dark:text-neutral-300">{cjkPunct(m.meaning)}</p>}
                            </div>
                            {m.redeemed && (
                                <span className="flex shrink-0 items-center gap-0.5 text-xs font-semibold text-green-700 dark:text-green-400">
                                    <Check size={14} aria-hidden />{t("missedRedeemed")}
                                </span>
                            )}
                            <SpeakButton text={ja ? (m.reading ?? m.word) : m.word} canTts={canTts} onSpeak={onSpeak} t={t} />
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/** 分享:有系統分享面板就用(手機),沒有就複製到剪貼簿 */
function useShare() {
    const [copied, setCopied] = useState(false);
    useEffect(() => {
        if (!copied) return;
        const id = setTimeout(() => setCopied(false), 2000);
        return () => clearTimeout(id);
    }, [copied]);
    async function share(text: string) {
        if (typeof navigator.share === "function") {
            try {
                await navigator.share({ text });
                return;
            } catch (e) {
                // 使用者按取消就算了;其他錯誤(不支援純文字等)退回複製
                if (e instanceof DOMException && e.name === "AbortError") return;
            }
        }
        try {
            await navigator.clipboard.writeText(text);
            setCopied(true);
        } catch {
            // 剪貼簿被擋(非安全來源等):沒有更好的退路,靜默
        }
    }
    return { copied, share };
}

function ShareButton({ text, t }: { text: string; t: T }) {
    const { copied, share } = useShare();
    return (
        <button type="button" onClick={() => void share(text)}
            className="flex items-center gap-1.5 rounded-lg bg-primary-700 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-primary-800">
            {copied ? <Check size={16} aria-hidden /> : <Share2 size={16} aria-hidden />}
            {copied ? t("dailyCopied") : t("dailyShare")}
        </button>
    );
}

/** 每日挑戰成績格(畫面版用色塊畫:不靠 emoji 字型,沒裝的裝置不會變豆腐;分享文字才用 emoji) */
function GridView({ grid }: { grid: string }) {
    return (
        <div aria-hidden className="grid grid-cols-10 gap-1">
            {Array.from(grid, (c, i) => (
                <span key={i} className={`h-5 w-5 rounded-sm ${c === "1" ? "bg-green-500" : "bg-red-500"}`} />
            ))}
        </div>
    );
}

/** 入口畫面的每日挑戰卡:今天還沒玩 → 開始;玩過 → 成績 + 分享;下方今日榜 */
export function DailyCard({ daily, record, played, busy, starting, shareText, onStart, t }: {
    daily: VocabDaily; record: DailyRecord | null; played: boolean; busy: boolean; starting: boolean;
    shareText: string | null; onStart: () => void; t: T;
}) {
    return (
        <section className="relative overflow-hidden rounded-xl border border-amber-300 bg-gradient-to-br from-amber-50 to-white p-5 shadow-sm dark:border-amber-800 dark:from-amber-950/60 dark:to-neutral-800 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-col gap-1">
                    <h2 className="flex flex-wrap items-center gap-x-1.5 text-lg font-bold">
                        <CalendarDays size={20} aria-hidden className="shrink-0 text-amber-600 dark:text-amber-400" />
                        {t("dailyTitle")}
                        <span className="text-sm font-normal text-neutral-500 dark:text-neutral-400 tabular-nums">{daily.date}</span>
                    </h2>
                    <p className="text-sm text-neutral-600 dark:text-neutral-300">{t("dailyDesc", { total: daily.total })}</p>
                </div>
                {!played && (
                    <button type="button" onClick={onStart} disabled={busy}
                        className="shrink-0 rounded-lg bg-amber-700 px-5 py-2.5 font-semibold text-white shadow-sm transition-colors hover:bg-amber-800 disabled:opacity-50">
                        {starting ? <Loader2 size={18} className="animate-spin" /> : t("dailyStart")}
                    </button>
                )}
            </div>

            {played && (
                <div className="flex flex-col items-center gap-2 rounded-lg bg-white/70 p-3 dark:bg-neutral-900/40">
                    {record ? (
                        <>
                            <p className="text-sm font-semibold">
                                {t("dailyMyResult", { correct: record.correct, total: record.total, time: fmtTime(record.secs) })}
                                {daily.me && <span className="ml-2 text-amber-700 dark:text-amber-400">{t("dailyRank", { rank: daily.me.rank })}</span>}
                            </p>
                            <GridView grid={record.grid} />
                            {shareText && <ShareButton text={shareText} t={t} />}
                        </>
                    ) : (
                        <p className="text-sm text-neutral-600 dark:text-neutral-300">
                            {daily.me
                                ? t("dailyMyResult", { correct: daily.me.correct_count, total: daily.total, time: fmtTime(daily.me.duration_secs) })
                                : t("dailyPlayed")}
                        </p>
                    )}
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("dailyComeBack")}</p>
                </div>
            )}

            {daily.top.length > 0 && (
                <div className="flex flex-col gap-1">
                    <h3 className="text-xs font-semibold text-neutral-500 dark:text-neutral-400">{t("dailyBoard")}</h3>
                    <ol className="flex flex-col text-sm">
                        {daily.top.slice(0, 5).map(r => (
                            <li key={`${r.rank}-${r.name}`} className="flex items-center gap-2 py-0.5">
                                <span className="w-5 text-right tabular-nums text-neutral-500 dark:text-neutral-400">{r.rank}</span>
                                <span className="min-w-0 flex-1 truncate">{r.name}</span>
                                <span className="tabular-nums font-semibold">{r.correct_count}/{daily.total}</span>
                                <span className="w-12 text-right tabular-nums text-neutral-500 dark:text-neutral-400">{fmtTime(r.duration_secs)}</span>
                            </li>
                        ))}
                    </ol>
                </div>
            )}
        </section>
    );
}

/** 每日挑戰結算:成績格 + 分享 + 名次 */
export function DailyResultCard({ record, rank, shareText, t }: {
    record: DailyRecord; rank: number | null; shareText: string; t: T;
}) {
    return (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-5 shadow-sm dark:border-amber-800 dark:bg-amber-950/40 flex flex-col items-center gap-3">
            <h2 className="flex items-center gap-1.5 font-bold">
                <CalendarDays size={18} aria-hidden className="text-amber-600 dark:text-amber-400" />
                {t("dailyTitle")} {record.date}
            </h2>
            <p className="text-sm font-semibold">
                {t("dailyMyResult", { correct: record.correct, total: record.total, time: fmtTime(record.secs) })}
                {rank != null && <span className="ml-2 text-amber-700 dark:text-amber-400">{t("dailyRank", { rank })}</span>}
            </p>
            <GridView grid={record.grid} />
            <ShareButton text={shareText} t={t} />
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{t("dailyComeBack")}</p>
        </div>
    );
}
