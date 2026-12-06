"use client";

import { useTranslations } from 'next-intl';
import { cn } from '@/libs/cn';
import { MAX_SKILL, WORKS, xpToNext, TICKS_PER_HOUR, MOOD_LOW } from '../engine/defs';
import type { Colonist, ColonyState } from '../engine/state';
import { moodOf, moodReasons } from '../engine/step';
import { CARD, Meter, MUTED } from './Shared';

export function ColonistList({ state }: { state: ColonyState }) {
    return (
        <ul className="grid gap-3 sm:grid-cols-2">
            {state.colonists.map(c => (
                <li key={c.id}>
                    <ColonistCard colonist={c} />
                </li>
            ))}
        </ul>
    );
}

function ColonistCard({ colonist: c }: { colonist: Colonist }) {
    const t = useTranslations('Colony');
    const mood = moodOf(c);
    const reasons = moodReasons(c);
    const a = c.activity;
    const activity = a.kind === 'work'
        ? t('activity.work', { work: t(`work.${a.work}`) })
        : a.kind === 'sleep' && c.sleep && !c.sleep.bed ? t('activity.sleepFloor') : t(`activity.${a.kind}`);
    const alert = a.kind === 'break' || a.kind === 'weak';

    return (
        <article className={cn(CARD, 'flex flex-col gap-3 p-4')}>
            <header className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{c.name}</h3>
                <span className={cn('text-sm', alert ? 'font-medium text-red-600 dark:text-red-400' : MUTED)}>{activity}</span>
            </header>

            <div className="flex flex-col gap-1.5">
                <Meter label={t('needs.food')} value={c.food} tone={c.food < 20 ? 'warn' : 'primary'} />
                <Meter label={t('needs.rest')} value={c.rest} tone={c.rest < 20 ? 'warn' : 'primary'} />
                <Meter label={t('needs.mood')} value={mood} tone={mood < MOOD_LOW ? 'warn' : 'primary'} />
            </div>

            <div>
                <h4 className={cn('mb-1 text-xs font-semibold', MUTED)}>{t('skills')}</h4>
                <ul className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm">
                    {WORKS.map(w => {
                        const s = c.skills[w];
                        const pct = s.level >= MAX_SKILL ? 100 : (s.xp / (xpToNext(s.level) * TICKS_PER_HOUR)) * 100;
                        return (
                            <li key={w} className="flex items-center justify-between gap-2" title={`${Math.floor(pct)}%`}>
                                <span>{t(`work.${w}`)}</span>
                                <span className="tabular-nums">{t('level', { level: s.level })}</span>
                            </li>
                        );
                    })}
                </ul>
            </div>

            <details className="text-sm">
                <summary className={cn('cursor-pointer select-none text-xs font-semibold', MUTED)}>
                    {t('thoughtsCount', { n: reasons.length })}
                </summary>
                {reasons.length === 0 ? (
                    <p className={cn('mt-1', MUTED)}>{t('noThoughts')}</p>
                ) : (
                    <ul className="mt-1 flex flex-col gap-0.5">
                        {reasons.map(r => (
                            <li key={r.id} className="flex justify-between gap-2">
                                <span>{t(`thought.${r.id}`)}</span>
                                <span className={cn('tabular-nums', r.mood < 0 ? 'text-red-600 dark:text-red-400' : 'text-primary-700 dark:text-primary-400')}>
                                    {r.mood > 0 ? `+${r.mood}` : r.mood}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </details>
        </article>
    );
}
