"use client";

import { useTranslations } from 'next-intl';
import { Lock, Plus, X } from 'lucide-react';
import { cn } from '@/libs/cn';
import { BUILDING_DEFS, BUILDINGS, type ResourceId } from '../engine/defs';
import { canEnqueue } from '../engine/actions';
import { canAfford } from '../engine/step';
import type { BuildJob, ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { CARD, MUTED } from './Shared';

export function BuildPanel({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const costText = (cost: Partial<Record<ResourceId, number>>) =>
        Object.entries(cost).map(([res, n]) => `${t(`res.${res as ResourceId}`)} ${n}`).join(t('sep'));
    const nobodyBuilds = state.colonists.every(c => c.priorities.build === 0);

    return (
        <div className="flex flex-col gap-4">
            <ul className="grid gap-3 sm:grid-cols-2">
                {BUILDINGS.map(b => {
                    const def = BUILDING_DEFS[b];
                    const allowed = canEnqueue(state, b);
                    const locked = def.requires !== undefined && !state.research.done.includes(def.requires);
                    return (
                        <li key={b} className={cn(CARD, 'flex flex-col gap-2 p-4')}>
                            <div className="flex items-baseline justify-between gap-2">
                                <h3 className="font-semibold">{t(`building.${b}.name`)}</h3>
                                <span className={cn('text-sm tabular-nums', MUTED)}>{t('owned', { n: state.buildings[b] })}</span>
                            </div>
                            <p className="text-sm">{t(`building.${b}.desc`)}</p>
                            <p className={cn('text-xs', MUTED)}>
                                {t('costLine', { cost: costText(def.cost), work: def.work })}
                            </p>
                            {locked && (
                                <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                                    <Lock className="h-3.5 w-3.5" aria-hidden />
                                    {t('buildRequires', { name: t(`research.${def.requires!}.name`) })}
                                </p>
                            )}
                            <button
                                type="button"
                                disabled={!allowed}
                                onClick={() => actions.enqueue(b)}
                                className="mt-auto flex items-center justify-center gap-1 self-start rounded-lg border border-neutral-300 px-3 py-1.5 text-sm transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-600 dark:hover:bg-neutral-700"
                            >
                                {allowed ? <><Plus className="h-4 w-4" aria-hidden />{t('enqueue')}</> : locked ? t('buildLocked') : t('maxReached')}
                            </button>
                        </li>
                    );
                })}
            </ul>

            <section className={cn(CARD, 'flex flex-col gap-3 p-4')} aria-labelledby="colony-queue">
                <div>
                    <h2 id="colony-queue" className="font-semibold">{t('queue')}</h2>
                    <p className={cn('text-xs', MUTED)}>{t('cancelRefundHint')}</p>
                </div>
                {nobodyBuilds && state.queue.length > 0 && (
                    <p className="text-sm text-amber-700 dark:text-amber-400">{t('jobNoBuilder')}</p>
                )}
                {state.queue.length === 0 ? (
                    <p className={cn('text-sm', MUTED)}>{t('queueEmpty')}</p>
                ) : (
                    <ol className="flex flex-col gap-2">
                        {state.queue.map((job, i) => (
                            <QueueRow key={job.id} job={job} first={i === 0} state={state} onCancel={() => actions.cancel(job.id)} />
                        ))}
                    </ol>
                )}
            </section>
        </div>
    );
}

function QueueRow({ job, first, state, onCancel }: { job: BuildJob; first: boolean; state: ColonyState; onCancel: () => void }) {
    const t = useTranslations('Colony');
    const def = BUILDING_DEFS[job.building];
    const name = t(`building.${job.building}.name`);
    const status = job.started ? t('jobBuilding') : first && !canAfford(state, job.building) ? t('jobWaiting') : t('jobQueued');
    const pct = Math.min(100, (job.progress / def.work) * 100);

    return (
        <li className="flex items-center gap-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium">{name}</span>
                    <span className={cn('text-xs', status === t('jobWaiting') ? 'text-amber-700 dark:text-amber-400' : MUTED)}>{status}</span>
                </div>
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
            </div>
            <button
                type="button"
                onClick={onCancel}
                aria-label={t('cancelAria', { building: name })}
                title={t('cancel')}
                className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-red-600 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-red-400"
            >
                <X className="h-4 w-4" aria-hidden />
            </button>
        </li>
    );
}
