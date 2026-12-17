"use client";

import { useLocale, useTranslations } from 'next-intl';
import { CalendarDays, Check, Flame, Play as PlayIcon } from 'lucide-react';
import { cn } from '@/libs/cn';
import { formatSiteDate } from '@/libs/public-datetime';
import { ConfirmTwiceButton, useConfirmTwice } from '../../_shared/ConfirmTwice';
import { DIFFICULTIES, type Difficulty } from '../engine/grid';
import { dailyDifficulty } from '../engine/pick';
import { streakOf, type Records } from '../engine/records';
import type { SaveFile } from '../engine/save';
import type { Game } from '../engine/state';
import type { SudokuActions } from '../useSudoku';
import { CARD, MUTED, PRIMARY_BTN, formatTime } from './styles';

const inProgress = (g: Game | null): g is Game => !!g && !g.done;
/** 動過才算，剛開的題目直接換掉不用問 */
const hasProgress = (g: Game | null) => inProgress(g) && g.undo.length > 0;

export function Menu({ save, today, actions }: { save: SaveFile; today: string; actions: SudokuActions }) {
    const t = useTranslations('Sudoku');
    const { free } = save.games;

    return (
        <>
            <DailyCard save={save} today={today} actions={actions} />

            <section className={cn(CARD, 'flex flex-col gap-3')}>
                <h2 className="font-semibold">{t('freeTitle')}</h2>
                {inProgress(free) && (
                    <button
                        type="button"
                        onClick={() => actions.resume('free')}
                        className={cn(PRIMARY_BTN, 'flex items-center justify-center gap-2')}
                    >
                        <PlayIcon className="h-4 w-4" />
                        {t('resumeFree', { difficulty: t(`difficulty.${free.difficulty}`), time: formatTime(free.elapsedMs) })}
                    </button>
                )}
                <div className="grid gap-2 sm:grid-cols-2">
                    {DIFFICULTIES.map(d => (
                        <DifficultyButton
                            key={d}
                            difficulty={d}
                            records={save.records}
                            needConfirm={hasProgress(free)}
                            onStart={() => actions.startFree(d)}
                        />
                    ))}
                </div>
            </section>
            <p className={cn('text-xs', MUTED)}>{t('localOnly')}</p>
        </>
    );
}

function DifficultyButton({ difficulty, records, needConfirm, onStart }: {
    difficulty: Difficulty; records: Records; needConfirm: boolean; onStart: () => void;
}) {
    const t = useTranslations('Sudoku');
    const { armed, press } = useConfirmTwice(onStart);
    const best = records.best[difficulty];

    return (
        <button
            type="button"
            onClick={needConfirm ? press : onStart}
            className={cn(
                'flex flex-col gap-1 rounded-lg border px-4 py-3 text-left transition-colors',
                armed
                    ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                    : 'border-neutral-300 hover:bg-neutral-100 dark:border-neutral-600 dark:hover:bg-neutral-700',
            )}
        >
            <span className="font-medium">{armed ? t('discardConfirm') : t(`difficulty.${difficulty}`)}</span>
            <span className={cn('text-xs', armed ? 'text-white' : MUTED)}>{t(`difficultyHint.${difficulty}`)}</span>
            <span className={cn('text-xs tabular-nums', armed ? 'text-white' : MUTED)}>
                {t('record', { count: records.completed[difficulty], best: best === null ? '—' : formatTime(best) })}
            </span>
        </button>
    );
}

function DailyCard({ save, today, actions }: { save: SaveFile; today: string; actions: SudokuActions }) {
    const t = useTranslations('Sudoku');
    const locale = useLocale();
    const { daily } = save.games;
    const result = save.records.daily[today];
    const streak = streakOf(save.records.daily, today);
    const dateLabel = (date: string) => formatSiteDate(`${date}T00:00:00+08:00`, locale, { month: 'long', day: 'numeric' });
    const isToday = daily?.date === today;

    return (
        <section className={cn(CARD, 'flex flex-col gap-3')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-semibold">
                    <CalendarDays className="h-5 w-5 text-primary-700 dark:text-primary-400" />
                    {t('dailyTitle')}
                </h2>
                {streak > 0 && (
                    <span className="flex items-center gap-1 text-sm text-orange-700 dark:text-orange-400">
                        <Flame className="h-4 w-4" />{t('streak', { count: streak })}
                    </span>
                )}
            </div>
            <p className={cn('text-sm', MUTED)}>
                {t('dailyInfo', { date: dateLabel(today), difficulty: t(`difficulty.${dailyDifficulty(today)}`) })}
            </p>
            {result && (
                <p className="flex items-center gap-1.5 text-sm">
                    <Check className="h-4 w-4 text-primary-700 dark:text-primary-400" />
                    {t('dailyDone', { time: formatTime(result.ms), hints: result.hints })}
                </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
                {/* 今天這題：還沒開始 → 開始；做到一半 → 繼續；做完 → 看盤面（不能重做） */}
                {isToday && (
                    <button type="button" className={PRIMARY_BTN} onClick={() => actions.resume('daily')}>
                        {daily.done ? t('dailyView') : t('dailyResume', { time: formatTime(daily.elapsedMs) })}
                    </button>
                )}
                {!isToday && !result && (hasProgress(daily)
                    ? <ConfirmTwiceButton label={t('dailyStart')} armedLabel={t('discardConfirm')} onConfirm={actions.startDaily} />
                    : <button type="button" className={PRIMARY_BTN} onClick={actions.startDaily}>{t('dailyStart')}</button>)}
                {/* 昨天以前沒做完的還能接著做，成績記在題目那天 */}
                {!isToday && hasProgress(daily) && daily?.date && (
                    <button type="button" className={PRIMARY_BTN} onClick={() => actions.resume('daily')}>
                        {t('dailyResumeOld', { date: dateLabel(daily.date) })}
                    </button>
                )}
            </div>
        </section>
    );
}
