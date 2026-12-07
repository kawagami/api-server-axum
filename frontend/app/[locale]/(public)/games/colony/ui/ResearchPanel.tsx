"use client";

import { useTranslations } from 'next-intl';
import { Check, FlaskConical, ListPlus, Lock, X } from 'lucide-react';
import { cn } from '@/libs/cn';
import { RESEARCH, RESEARCH_DEFS, type ResearchId } from '../engine/defs';
import { canResearch } from '../engine/actions';
import type { ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { CARD, MUTED } from './Shared';

export function ResearchPanel({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const { done, current, progress, queue } = state.research;
    const noBench = state.buildings.researchBench < 1;
    const nobody = state.colonists.every(c => c.priorities.research === 0);

    return (
        <div className="flex flex-col gap-3">
            <p className={cn('text-sm', MUTED)}>{t('researchHint')}</p>
            {noBench && <p className="text-sm text-amber-700 dark:text-amber-400">{t('researchNoBench')}</p>}
            {!noBench && nobody && <p className="text-sm text-amber-700 dark:text-amber-400">{t('researchNobody')}</p>}

            <ul className="grid gap-3 sm:grid-cols-2">
                {RESEARCH.map((id: ResearchId) => {
                    const def = RESEARCH_DEFS[id];
                    const isDone = done.includes(id);
                    const isCurrent = current === id;
                    const queuedAt = queue.indexOf(id);
                    const available = canResearch(state, id);
                    // 沒在研究、又能研究：直接開始；其他情況是加入／移出排隊
                    const startsNow = current === null && available;
                    const points = progress[id] ?? 0;
                    const pct = isDone ? 100 : Math.min(100, (points / def.cost) * 100);
                    const name = t(`research.${id}.name`);
                    return (
                        <li key={id} className={cn(CARD, 'flex flex-col gap-2 p-4', isCurrent && 'border-primary-600 dark:border-primary-500')}>
                            <div className="flex items-baseline justify-between gap-2">
                                <h3 className="flex items-center gap-1.5 font-semibold">
                                    {isDone && <Check className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />}
                                    {!isDone && !available && <Lock className={cn('h-4 w-4', MUTED)} aria-hidden />}
                                    {name}
                                </h3>
                                <span className={cn('text-xs tabular-nums', MUTED)}>
                                    {isDone ? t('researchDone') : t('researchPoints', { n: Math.floor(points), total: def.cost })}
                                    {queuedAt >= 0 && <span className="ml-2 rounded-full bg-primary-50 px-2 py-0.5 text-primary-700 dark:bg-primary-950 dark:text-primary-300">{t('researchQueued', { n: queuedAt + 1 })}</span>}
                                </span>
                            </div>
                            <p className="text-sm">{t(`research.${id}.desc`)}</p>
                            {def.requires && !available && !isDone && (
                                <p className={cn('text-xs', MUTED)}>{t('researchRequires', { name: t(`research.${def.requires}.name`) })}</p>
                            )}
                            <div
                                className="h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700"
                                role="progressbar"
                                aria-label={name}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(pct)}
                            >
                                <div className="h-full rounded-full bg-primary-600" style={{ width: `${pct}%` }} />
                            </div>
                            {!isDone && (
                                <button
                                    type="button"
                                    aria-pressed={isCurrent || queuedAt >= 0}
                                    onClick={() => (isCurrent ? actions.setResearch(null) : actions.toggleResearchQueue(id))}
                                    className={cn(
                                        'mt-1 flex items-center justify-center gap-1 self-start rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                                        isCurrent
                                            ? 'border-primary-700 bg-primary-700 text-white hover:bg-primary-800'
                                            : 'border-neutral-300 hover:bg-neutral-100 dark:border-neutral-600 dark:hover:bg-neutral-700',
                                    )}
                                >
                                    {isCurrent || queuedAt >= 0 ? <X className="h-4 w-4" aria-hidden /> : startsNow ? <FlaskConical className="h-4 w-4" aria-hidden /> : <ListPlus className="h-4 w-4" aria-hidden />}
                                    {isCurrent ? t('researchStop') : queuedAt >= 0 ? t('researchUnqueue') : startsNow ? t('researchStart') : t('researchQueue')}
                                </button>
                            )}
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}
