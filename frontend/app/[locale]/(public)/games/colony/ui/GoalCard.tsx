"use client";

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Flag, PartyPopper, Tent } from 'lucide-react';
import { cn } from '@/libs/cn';
import { GOAL_REWARD, GOALS, type ResourceId } from '../engine/defs';
import { goalProgress, pendingGoals } from '../engine/goals';
import { legacyEarned } from '../engine/legacy';
import type { ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { LegacyDialog, useLegacyLine } from './LegacyDialog';
import { CARD, MUTED } from './Shared';

/** 目前的目標（還沒完成的第一個）與進度、獎勵，加一行「下一個」；全部完成後顯示結局與「前往新的荒地」 */
export function GoalCard({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const [id, next] = pendingGoals(state);
    const [departing, setDeparting] = useState(false);
    const legacyLine = useLegacyLine(state);

    if (id === undefined) {
        return (
            <section className={cn(CARD, 'flex items-start gap-3 p-4')} aria-label={t('goalTitle')}>
                <PartyPopper className="mt-0.5 h-5 w-5 shrink-0 text-primary-700 dark:text-primary-400" aria-hidden />
                <div className="flex flex-col items-start gap-2">
                    <div className="flex flex-col gap-0.5">
                        <h2 className="font-semibold">{t('goalAllDone')}</h2>
                        <p className={cn('text-sm', MUTED)}>{t('goalAllDoneBody')}</p>
                    </div>
                    <p className="text-sm">{t('legacy.hint', { n: legacyEarned(state).total })}</p>
                    <button
                        type="button"
                        onClick={() => setDeparting(true)}
                        className="flex items-center gap-1.5 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-800"
                    >
                        <Tent className="h-4 w-4" aria-hidden />
                        {t('legacy.depart')}
                    </button>
                    {legacyLine && <p className={cn('text-xs', MUTED)}>{legacyLine}</p>}
                </div>
                {departing && <LegacyDialog state={state} actions={actions} onClose={() => setDeparting(false)} />}
            </section>
        );
    }

    const { n, of } = goalProgress(state, id);
    const reward = GOAL_REWARD[id];
    const rewardText = reward.kind === 'colonist'
        ? t('goalRewardColonist')
        : reward.kind === 'resources'
            ? Object.entries(reward.resources).map(([res, v]) => `${t(`res.${res as ResourceId}`)} ${v}`).join(t('sep'))
            : null;

    return (
        <section className={cn(CARD, 'flex items-start gap-3 p-4')} aria-labelledby="colony-goal">
            <Flag className="mt-0.5 h-5 w-5 shrink-0 text-primary-700 dark:text-primary-400" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <h2 id="colony-goal" className="font-semibold">
                        <span className={cn('mr-2 text-sm font-normal tabular-nums', MUTED)}>{t('goalStep', { n: state.goalsDone.length, total: GOALS.length })}</span>
                        {t(`goal.${id}.name`)}
                    </h2>
                    <span className={cn('text-sm tabular-nums', MUTED)}>{t('goalProgress', { n, of })}</span>
                </div>
                <p className={cn('text-sm', MUTED)}>{t(`goal.${id}.hint`)}</p>
                <div className="h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700" role="progressbar" aria-valuemin={0} aria-valuemax={of} aria-valuenow={n} aria-label={t(`goal.${id}.name`)}>
                    <div className="h-full rounded-full bg-primary-600 transition-[width]" style={{ width: `${(n / of) * 100}%` }} />
                </div>
                {rewardText && <p className="text-xs text-primary-700 dark:text-primary-400">{t('goalReward', { reward: rewardText })}</p>}
                {next !== undefined && (
                    <p className={cn('text-xs', MUTED)}>
                        {t('goalNext', { name: t(`goal.${next}.name`), progress: t('goalProgress', goalProgress(state, next)) })}
                    </p>
                )}
                {legacyLine && <p className={cn('text-xs', MUTED)}>{legacyLine}</p>}
            </div>
        </section>
    );
}
