"use client";

import { useTranslations } from 'next-intl';
import { cn } from '@/libs/cn';
import { MAX_SKILL, SKILLS, xpToNext, TICKS_PER_HOUR, MOOD_LOW, TRAITS, type SkillId, type TraitId } from '../engine/defs';
import { moodColony, type MoodColony } from '../engine/core';
import type { Colonist, ColonyState, Effect } from '../engine/state';
import { moodOf, moodReasons } from '../engine/step';
import { CARD, Meter, MUTED } from './Shared';

export function ColonistList({ state }: { state: ColonyState }) {
    return (
        <ul className="grid gap-3 sm:grid-cols-2">
            {state.colonists.map(c => (
                <li key={c.id}>
                    <ColonistCard colonist={c} effects={state.effects} colony={moodColony(state)} />
                </li>
            ))}
        </ul>
    );
}

const isTrait = (id: string): id is TraitId => (TRAITS as readonly string[]).includes(id);

function ColonistCard({ colonist: c, effects, colony }: { colonist: Colonist; effects: readonly Effect[]; colony: MoodColony }) {
    const t = useTranslations('Colony');
    const mood = moodOf(c, effects, colony);
    const reasons = moodReasons(c, effects, colony);
    const skillName = (w: SkillId) => (w === 'combat' ? t('skillCombat') : t(`work.${w}`));
    const a = c.activity;
    const activity = a.kind === 'work'
        ? t('activity.work', { work: t(`work.${a.work}`) })
        : a.kind === 'sleep' && c.sleep && !c.sleep.bed ? t('activity.sleepFloor') : t(`activity.${a.kind}`);
    const alert = a.kind === 'break' || a.kind === 'weak' || a.kind === 'sick' || a.kind === 'injured';

    return (
        <article className={cn(CARD, 'flex flex-col gap-3 p-4')}>
            <header className="flex items-baseline justify-between gap-2">
                <h3 className="font-semibold">{c.name}</h3>
                <span className={cn('text-sm', alert ? 'font-medium text-red-600 dark:text-red-400' : MUTED)}>{activity}</span>
            </header>

            <ul className="-mt-1 flex flex-wrap gap-1.5" aria-label={t('traits')}>
                {c.traits.map(tr => (
                    <li
                        key={tr}
                        title={t(`trait.${tr}.desc`)}
                        className="rounded-full bg-primary-50 px-2 py-0.5 text-xs text-primary-700 dark:bg-primary-950 dark:text-primary-300"
                    >
                        {t(`trait.${tr}.name`)}
                        <span className="sr-only">{t('traitSr', { desc: t(`trait.${tr}.desc`) })}</span>
                    </li>
                ))}
            </ul>

            <div className="flex flex-col gap-1.5">
                <Meter label={t('needs.food')} value={c.food} tone={c.food < 20 ? 'warn' : 'primary'} />
                <Meter label={t('needs.rest')} value={c.rest} tone={c.rest < 20 ? 'warn' : 'primary'} />
                <Meter label={t('needs.mood')} value={mood} tone={mood < MOOD_LOW ? 'warn' : 'primary'} />
            </div>

            {/* 技能表收起來（8 個人在手機上會很長），摘要列出最高的兩項 */}
            <details className="text-sm">
                <summary className={cn('cursor-pointer select-none text-xs font-semibold', MUTED)}>
                    {t('skillsTop', {
                        list: [...SKILLS]
                            .sort((x, y) => c.skills[y].level - c.skills[x].level)
                            .slice(0, 2)
                            .map(w => `${skillName(w)} ${t('level', { level: c.skills[w].level })}`)
                            .join(t('sep')),
                    })}
                </summary>
                <ul className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5">
                    {SKILLS.map(w => {
                        const s = c.skills[w];
                        const pct = s.level >= MAX_SKILL ? 100 : (s.xp / (xpToNext(s.level) * TICKS_PER_HOUR)) * 100;
                        return (
                            <li key={w} className="flex items-center justify-between gap-2" title={`${Math.floor(pct)}%`}>
                                <span>{skillName(w)}</span>
                                <span className="tabular-nums">{t('level', { level: s.level })}</span>
                            </li>
                        );
                    })}
                </ul>
            </details>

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
                                <span>{isTrait(r.id) ? t('traitThought', { trait: t(`trait.${r.id}.name`) }) : t(`thought.${r.id}`)}</span>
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
