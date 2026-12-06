"use client";

import { useTranslations } from 'next-intl';
import { RotateCcw, Trophy } from 'lucide-react';
import { cn } from '@/libs/cn';
import type { GameOverData } from './farm-types';

/// 結算（不可關閉的結局遮罩，不走 Modal）：名次 + 計分明細表（列＝計分項、欄＝玩家）。
/// 以前只有總分，看不出 -67 是怎麼來的。名次＝分數比我高的人數 + 1（同分同名次，和語音同算法）
export function FarmGameOver({ gameOver, mySeat, seatName, onBack }: {
    gameOver: GameOverData;
    mySeat: number | null;
    seatName: (seat: number) => string;
    onBack: () => void;
}) {
    const t = useTranslations('Farm');
    const { scores, breakdown } = gameOver;
    const order = scores.map((score, seat) => ({ score, seat })).sort((a, b) => b.score - a.score);
    const rankOf = (score: number) => scores.filter(s => s > score).length + 1;
    // 每家的明細項目順序相同（後端固定），取第一家的當列
    const items = breakdown?.[0]?.map(i => i.item) ?? [];
    const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/80 p-4 backdrop-blur-xs">
            <div role="dialog" aria-modal="true" aria-labelledby="farm-gameover-title"
                className="flex max-h-full w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-lg bg-white p-5 dark:bg-neutral-800">
                <h2 id="farm-gameover-title" className="flex items-center justify-center gap-2 text-2xl font-bold text-neutral-800 dark:text-neutral-100">
                    <Trophy className="h-6 w-6 text-amber-700 dark:text-amber-400" />{t('gameOverTitle')}
                </h2>
                <ul className="flex flex-col gap-1 text-sm">
                    {order.map(e => (
                        <li key={e.seat} className="flex justify-between rounded-sm px-2 py-1 odd:bg-neutral-100 dark:odd:bg-neutral-700">
                            <span>{rankOf(e.score)}. {seatName(e.seat)}{e.seat === mySeat && `（${t('youTag')}）`}</span>
                            <span className="font-mono font-semibold">{e.score}</span>
                        </li>
                    ))}
                </ul>

                {breakdown && items.length > 0 && (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <caption className="mb-1 text-left text-sm font-semibold text-neutral-600 dark:text-neutral-300">{t('scoreBreakdown')}</caption>
                            <thead>
                                <tr className="border-b border-neutral-200 dark:border-neutral-600">
                                    <th scope="col" className="py-1 pr-2 text-left font-medium text-neutral-500 dark:text-neutral-400">{t('scoreItem')}</th>
                                    {order.map(e => (
                                        <th key={e.seat} scope="col" className={cn('px-1 py-1 text-right font-medium', e.seat === mySeat ? 'text-primary-700 dark:text-primary-300' : 'text-neutral-600 dark:text-neutral-300')}>
                                            <span className="block max-w-20 truncate">{seatName(e.seat)}</span>
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((key, row) => (
                                    <tr key={key} className="border-b border-neutral-100 dark:border-neutral-700">
                                        <th scope="row" className="py-1 pr-2 text-left font-normal text-neutral-600 dark:text-neutral-300">{t(`score_${key}`)}</th>
                                        {order.map(e => {
                                            const it = breakdown[e.seat]?.[row];
                                            if (!it) return <td key={e.seat} />;
                                            return (
                                                <td key={e.seat} className={cn('px-1 py-1 text-right font-mono', e.seat === mySeat && 'font-semibold')}>
                                                    <span className={it.points < 0 ? 'text-red-600 dark:text-red-400' : 'text-neutral-800 dark:text-neutral-100'}>{signed(it.points)}</span>
                                                    {/* 計分依據的數量：穀 6、乞討 4… */}
                                                    <span className="ml-1 text-neutral-500 dark:text-neutral-400">({it.count})</span>
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))}
                                <tr>
                                    <th scope="row" className="py-1 pr-2 text-left font-semibold">{t('scoreTotal')}</th>
                                    {order.map(e => (
                                        <td key={e.seat} className="px-1 py-1 text-right font-mono font-bold">{e.score}</td>
                                    ))}
                                </tr>
                            </tbody>
                        </table>
                        <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">{t('scoreCountHint')}</p>
                    </div>
                )}

                <button onClick={onBack} className="flex items-center justify-center gap-2 rounded-lg bg-primary-700 px-4 py-2 font-medium text-white transition-colors hover:bg-primary-800">
                    <RotateCcw className="h-4 w-4" />{t('backToLobby')}
                </button>
            </div>
        </div>
    );
}
