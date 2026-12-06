"use client";

import { useTranslations } from 'next-intl';
import { Beef, Hammer, Mountain, Soup, Target, TreePine } from 'lucide-react';
import { cn } from '@/libs/cn';
import { RESOURCES, type ResourceId } from '../engine/defs';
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
        </div>
    );
}
