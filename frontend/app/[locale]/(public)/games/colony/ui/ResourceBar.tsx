"use client";

import { useTranslations } from 'next-intl';
import { Beef, Hammer, Mountain, Snowflake, Soup, Sprout, Target, TreePine } from 'lucide-react';
import { cn } from '@/libs/cn';
import { RESOURCES, TICKS_PER_DAY, TICKS_PER_HOUR, type ResourceId } from '../engine/defs';
import { capOf, dayOf, limitOf, type ColonyState } from '../engine/state';
import { amount, CARD, clockOf, MUTED } from './Shared';

const ICON: Record<ResourceId, typeof Beef> = { rawFood: Beef, meal: Soup, wood: TreePine, stone: Mountain };

/** 頂部列：遊戲日期時間與四種資源 */
export function ResourceBar({ state }: { state: ColonyState }) {
    const t = useTranslations('Colony');
    const cap = capOf(state);

    return (
        <div className={cn(CARD, 'flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3')}>
            <span className="flex items-center gap-1.5 font-semibold tabular-nums">
                <Hammer className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                {t('dayTime', { day: dayOf(state.tick), time: clockOf(state.tick) })}
            </span>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {RESOURCES.map(res => {
                    const Icon = ICON[res];
                    const n = amount(state.resources[res]);
                    const atLimit = n >= amount(limitOf(state, res));
                    return (
                        <li key={res} className="flex items-center gap-1" title={atLimit ? t('atTarget') : undefined}>
                            <Icon className={cn('h-4 w-4', MUTED)} aria-hidden />
                            <span className="sr-only">{t('resAmount', { res: t(`res.${res}`), amount: n, cap })}</span>
                            <span aria-hidden className="tabular-nums">
                                <span className={MUTED}>{t(`res.${res}`)}</span>{' '}
                                <span className="font-semibold text-neutral-800 dark:text-neutral-100">{n}</span>
                                <span className={MUTED}>／{cap}</span>
                            </span>
                            {atLimit && (
                                <>
                                    <Target className="h-3.5 w-3.5 text-primary-700 dark:text-primary-400" aria-hidden />
                                    <span className="sr-only">{t('atTarget')}</span>
                                </>
                            )}
                        </li>
                    );
                })}
            </ul>
            {state.effects.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                    {state.effects.map(e => {
                        const left = e.until - state.tick;
                        const time = left >= TICKS_PER_DAY
                            ? t('effectDays', { n: (left / TICKS_PER_DAY).toFixed(1) })
                            : t('effectHours', { n: Math.ceil(left / TICKS_PER_HOUR) });
                        const Icon = e.id === 'harvest' ? Sprout : Snowflake;
                        return (
                            <li
                                key={e.id}
                                title={t(`effect.${e.id}.desc`)}
                                className={cn(
                                    'flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium',
                                    e.id === 'harvest'
                                        ? 'bg-primary-50 text-primary-700 dark:bg-primary-950 dark:text-primary-300'
                                        : 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
                                )}
                            >
                                <Icon className="h-3.5 w-3.5" aria-hidden />
                                {t('effectChip', { effect: t(`effect.${e.id}.name`), time })}
                                <span className="sr-only">{t('traitSr', { desc: t(`effect.${e.id}.desc`) })}</span>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}
