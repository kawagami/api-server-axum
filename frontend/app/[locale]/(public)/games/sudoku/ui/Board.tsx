"use client";

import { memo, useEffect, useMemo, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/libs/cn';
import { UNITS, bit, boxOf, colOf, conflictsOf, digitsOf, rowOf } from '../engine/grid';
import type { Game, Hint } from '../engine/state';

const LINES = [0, 1, 2, 3, 4, 5, 6, 7, 8];

/**
 * 盤面。整盤只有一個 Tab 停留點（選取的格子），方向鍵與數字鍵由 Play 統一處理。
 * memo：計時每秒重繪 Play，盤面沒變就不跟著畫
 */
export const Board = memo(function Board({ game, selected, hint, onSelect }: {
    game: Game; selected: number; hint: Hint | null; onSelect: (cell: number) => void;
}) {
    const t = useTranslations('Sudoku');
    const ref = useRef<HTMLDivElement>(null);
    const conflicts = useMemo(() => conflictsOf(game.values), [game.values]);
    const hintUnit = useMemo(() => new Set(hint?.kind === 'place' && hint.unit !== null ? UNITS[hint.unit] : []), [hint]);
    const digit = game.values[selected];

    // 選取格換了（點擊、方向鍵、提示）就把焦點帶過去；一進盤面也是，鍵盤可以直接開始打
    useEffect(() => {
        ref.current?.querySelector<HTMLElement>(`[data-cell="${selected}"]`)?.focus({ preventScroll: true });
    }, [selected]);

    const label = (i: number) => {
        const v = game.values[i];
        const content = game.givens[i] ? t('cellGiven', { digit: v })
            : v ? t(conflicts.has(i) ? 'cellConflict' : 'cellFilled', { digit: v })
                : game.notes[i] ? t('cellNotes', { digits: digitsOf(game.notes[i]).join(' ') }) : t('cellEmpty');
        return t('cellLabel', { row: rowOf(i) + 1, col: colOf(i) + 1, content });
    };

    const background = (i: number) => {
        if (hint?.cell === i) return 'bg-amber-300 dark:bg-amber-700';
        if (conflicts.has(i)) return i === selected ? 'bg-red-200 dark:bg-red-800' : 'bg-red-100 dark:bg-red-950';
        if (i === selected) return 'bg-primary-300 dark:bg-primary-700';
        if (digit && game.values[i] === digit) return 'bg-primary-200 dark:bg-primary-800';
        if (hintUnit.has(i)) return 'bg-amber-100 dark:bg-amber-950';
        if (rowOf(i) === rowOf(selected) || colOf(i) === colOf(selected) || boxOf(i) === boxOf(selected)) return 'bg-primary-50 dark:bg-neutral-700';
        return 'bg-white dark:bg-neutral-800';
    };

    const color = (i: number) => {
        if (conflicts.has(i) && !game.givens[i]) return 'text-red-800 dark:text-red-200';
        return game.givens[i] ? 'font-bold text-neutral-900 dark:text-neutral-50' : 'text-primary-800 dark:text-primary-200';
    };

    return (
        <div
            ref={ref}
            role="grid"
            aria-label={t('boardLabel')}
            className="grid aspect-square w-full touch-manipulation grid-cols-9 grid-rows-9 overflow-hidden rounded-lg border-2 border-neutral-700 select-none dark:border-neutral-300"
        >
            {LINES.map(r => (
                <div key={r} role="row" className="contents">
                    {LINES.map(c => {
                        const i = r * 9 + c;
                        const v = game.values[i];
                        return (
                            <button
                                key={c}
                                type="button"
                                role="gridcell"
                                data-cell={i}
                                tabIndex={i === selected ? 0 : -1}
                                aria-selected={i === selected}
                                aria-readonly={game.givens[i] !== 0}
                                aria-label={label(i)}
                                onClick={() => onSelect(i)}
                                className={cn(
                                    // 焦點框往內縮（!：蓋過 globals.css 的全域規則），否則會被隔壁格子蓋掉
                                    'flex min-h-0 min-w-0 items-center justify-center text-xl leading-none tabular-nums focus-visible:-outline-offset-2! sm:text-2xl',
                                    c < 8 && (c % 3 === 2 ? 'border-r-2 border-r-neutral-700 dark:border-r-neutral-300' : 'border-r border-r-neutral-300 dark:border-r-neutral-600'),
                                    r < 8 && (r % 3 === 2 ? 'border-b-2 border-b-neutral-700 dark:border-b-neutral-300' : 'border-b border-b-neutral-300 dark:border-b-neutral-600'),
                                    background(i),
                                    color(i),
                                )}
                            >
                                {v || (game.notes[i] !== 0 && (
                                    <span className="grid h-full w-full grid-cols-3 grid-rows-3 p-px text-[0.65rem] text-neutral-600 sm:text-xs dark:text-neutral-300">
                                        {LINES.map(n => (
                                            <span
                                                key={n}
                                                className={cn('flex items-center justify-center', n + 1 === digit && 'font-bold text-primary-800 dark:text-primary-200')}
                                            >
                                                {game.notes[i] & bit(n + 1) ? n + 1 : ''}
                                            </span>
                                        ))}
                                    </span>
                                ))}
                            </button>
                        );
                    })}
                </div>
            ))}
        </div>
    );
});
