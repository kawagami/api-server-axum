"use client";

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Compass, Gem, Lock } from 'lucide-react';
import { cn } from '@/libs/cn';
import {
    EXPEDITION_DEFS, EXPEDITION_GUIDE_POWER, EXPEDITION_TEAM_MAX, EXPEDITIONS, RELIC_DEFENSE, RELIC_MAX, RELIC_MOOD, RELIC_WORK,
    RELIC_WORK_BONUS, RELICS, TICK_MS, TICKS_PER_DAY, type ExpeditionId, type RelicId,
} from '../engine/defs';
import { canStartExpedition, expeditionChance, mealsFor } from '../engine/expedition';
import { canFight } from '../engine/raid';
import { dayOf, type ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { amount, CARD, clockOf, MUTED } from './Shared';

const BTN = 'rounded-lg border border-neutral-300 px-3 py-1.5 text-sm transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-600 dark:hover:bg-neutral-700';
const PRIMARY_BTN = 'rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-40';
/** 遊戲時間 → 現實分鐘 */
const realMinutes = (ticks: number) => Math.max(1, Math.ceil((ticks * TICK_MS) / 60000));

export function ExpeditionPanel({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const unlocked = state.research.done.includes('scouting');
    const exp = state.expedition;

    return (
        <div className="flex flex-col gap-4">
            <p className={cn('text-sm', MUTED)}>{t('expeditionHint')}</p>
            {!unlocked && (
                <p className="flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400">
                    <Lock className="h-4 w-4" aria-hidden />{t('expeditionLocked')}
                </p>
            )}
            {unlocked && exp && exp.returnAt !== null && <ExpeditionOut state={state} actions={actions} />}
            {unlocked && exp && exp.returnAt === null && <ExpeditionWaiting state={state} actions={actions} />}
            {unlocked && !exp && <ExpeditionPlan state={state} actions={actions} />}
            <RelicGrid state={state} />
        </div>
    );
}

function RepeatToggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
    const t = useTranslations('Colony');
    return (
        <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 accent-primary-700" checked={checked} onChange={e => onChange(e.target.checked)} />
            <span>{t('expeditionRepeat')}<span className={cn('block text-xs', MUTED)}>{t('expeditionRepeatHint')}</span></span>
        </label>
    );
}

/** 隊伍在外面：去哪、誰、什麼時候回來 */
function ExpeditionOut({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const exp = state.expedition!;
    const returnAt = exp.returnAt!;
    const names = state.colonists.filter(c => exp.members.includes(c.id)).map(c => c.name);
    return (
        <section className={cn(CARD, 'flex flex-col gap-3 border-primary-300 p-4 dark:border-primary-800')} aria-labelledby="colony-exp-out">
            <h2 id="colony-exp-out" className="flex items-center gap-1.5 font-semibold">
                <Compass className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                {t('expeditionOut', { place: t(`expedition.${exp.id}.name`) })}
            </h2>
            <p className="text-sm">{t('expeditionMembers', { names: names.join(t('sep')) })}{exp.guide && <>{t('sep')}{t('expeditionWithGuide')}</>}</p>
            <p className={cn('text-sm', MUTED)}>
                {t('expeditionReturns', { day: dayOf(returnAt), time: clockOf(returnAt), min: realMinutes(returnAt - state.tick) })}
            </p>
            <RepeatToggle checked={exp.repeat} onChange={actions.setExpeditionRepeat} />
        </section>
    );
}

/** 開了再出發、回來在家等：還差什麼 */
function ExpeditionWaiting({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const exp = state.expedition!;
    const members = state.colonists.filter(c => exp.members.includes(c.id));
    const notReady = members.filter(c => !canFight(c)).map(c => c.name);
    const meals = mealsFor(exp.id, members.length);
    return (
        <section className={cn(CARD, 'flex flex-col gap-3 p-4')} aria-labelledby="colony-exp-wait">
            <h2 id="colony-exp-wait" className="flex items-center gap-1.5 font-semibold">
                <Compass className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                {t('expeditionWaiting', { place: t(`expedition.${exp.id}.name`) })}
            </h2>
            <p className="text-sm">{t('expeditionMembers', { names: members.map(c => c.name).join(t('sep')) })}</p>
            <ul className="flex flex-col gap-0.5 text-sm text-amber-700 dark:text-amber-400">
                {notReady.length > 0 && <li>{t('expeditionWaitPeople', { names: notReady.join(t('sep')) })}</li>}
                {state.resources.meal < meals && <li>{t('expeditionWaitMeals', { n: meals, have: amount(state.resources.meal) })}</li>}
            </ul>
            <button type="button" className={cn(BTN, 'self-start')} onClick={() => actions.setExpeditionRepeat(false)}>
                {t('expeditionDisband')}
            </button>
        </section>
    );
}

/** 選地點、隊員、嚮導、要不要再出發 */
function ExpeditionPlan({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const [dest, setDest] = useState<ExpeditionId>('near');
    const [picked, setPicked] = useState<number[]>([]);
    const [guide, setGuide] = useState(false);
    const [repeat, setRepeat] = useState(true);

    // 選了之後生病、受傷的人自動不算
    const team = state.colonists.filter(c => picked.includes(c.id) && canFight(c));
    const teamIds = team.map(c => c.id);
    const meals = mealsFor(dest, Math.max(1, team.length));
    const guideCost = EXPEDITION_DEFS[dest].guide;
    const useGuide = guide && state.resources.silver >= guideCost;
    const pct = Math.round(expeditionChance(state, dest, team, useGuide) * 100);
    const ready = canStartExpedition(state, dest, teamIds, useGuide);

    const toggle = (id: number) => setPicked(p => (p.includes(id) ? p.filter(x => x !== id) : [...p.filter(x => teamIds.includes(x)), id]));

    return (
        <section className={cn(CARD, 'flex flex-col gap-4 p-4')} aria-labelledby="colony-exp-plan">
            <h2 id="colony-exp-plan" className="flex items-center gap-1.5 font-semibold">
                <Compass className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                {t('expeditionPlan')}
            </h2>

            <fieldset className="grid gap-2 sm:grid-cols-3">
                <legend className={cn('mb-1 text-xs font-semibold', MUTED)}>{t('expeditionDest')}</legend>
                {EXPEDITIONS.map(id => {
                    const def = EXPEDITION_DEFS[id];
                    const checked = dest === id;
                    return (
                        <label
                            key={id}
                            className={cn(
                                'flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-primary-500',
                                checked
                                    ? 'border-primary-600 bg-primary-50 dark:border-primary-500 dark:bg-primary-950'
                                    : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800',
                            )}
                        >
                            <span className="flex items-center gap-2 font-medium">
                                <input type="radio" name="colony-exp-dest" className="accent-primary-700" checked={checked} onChange={() => setDest(id)} />
                                {t(`expedition.${id}.name`)}
                            </span>
                            <span className={MUTED}>{t('expeditionDays', { n: def.days, min: realMinutes(def.days * TICKS_PER_DAY) })}</span>
                            <span className={MUTED}>{t('expeditionDanger', { n: def.danger })}</span>
                            <span className={MUTED}>
                                {t('expeditionLoot', {
                                    min: def.silver[0],
                                    max: def.silver[1],
                                    relics: def.relics >= 1 ? t('expeditionRelicsSure', { n: def.relics }) : t('expeditionRelicsChance', { pct: Math.round(def.relics * 100) }),
                                })}
                            </span>
                        </label>
                    );
                })}
            </fieldset>

            <fieldset className="flex flex-col gap-1.5">
                <legend className={cn('mb-1 text-xs font-semibold', MUTED)}>{t('expeditionTeam', { n: EXPEDITION_TEAM_MAX })}</legend>
                <ul className="grid gap-1.5 sm:grid-cols-2">
                    {state.colonists.map(c => {
                        const able = canFight(c);
                        const checked = teamIds.includes(c.id);
                        const disabled = !able || (!checked && team.length >= EXPEDITION_TEAM_MAX);
                        return (
                            <li key={c.id}>
                                <label className={cn('flex items-center justify-between gap-2 rounded-lg border border-neutral-200 px-3 py-2 text-sm dark:border-neutral-700', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800')}>
                                    <span className="flex items-center gap-2">
                                        <input type="checkbox" className="accent-primary-700" checked={checked} disabled={disabled} onChange={() => toggle(c.id)} />
                                        <span className="font-medium">{c.name}</span>
                                    </span>
                                    <span className={cn('text-xs tabular-nums', MUTED)}>
                                        {able ? t('expeditionCombat', { level: c.skills.combat.level }) : t(`activity.${c.activity.kind}`)}
                                    </span>
                                </label>
                            </li>
                        );
                    })}
                </ul>
            </fieldset>

            <div className="flex flex-col gap-2">
                <label className={cn('flex items-start gap-2 text-sm', state.resources.silver < guideCost && 'opacity-50')}>
                    <input type="checkbox" className="mt-0.5 accent-primary-700" checked={useGuide} disabled={state.resources.silver < guideCost} onChange={e => setGuide(e.target.checked)} />
                    <span>{t('expeditionGuide', { price: guideCost, power: EXPEDITION_GUIDE_POWER })}</span>
                </label>
                <RepeatToggle checked={repeat} onChange={setRepeat} />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-3 dark:border-neutral-700">
                <p className="text-sm">
                    {t('expeditionChance', { pct })}
                    <span className={cn('ml-3', state.resources.meal < meals ? 'text-amber-700 dark:text-amber-400' : MUTED)}>
                        {t('expeditionMeals', { n: meals, have: amount(state.resources.meal) })}
                    </span>
                </p>
                <button
                    type="button"
                    className={PRIMARY_BTN}
                    disabled={!ready}
                    onClick={() => {
                        actions.startExpedition(dest, teamIds, repeat, useGuide);
                        setPicked([]);
                    }}
                >
                    {t('expeditionSend')}
                </button>
            </div>
        </section>
    );
}

/** 遺物每個的效果說明（商隊面板也用） */
export function useRelicEffect() {
    const t = useTranslations('Colony');
    return (id: RelicId): string => {
        const work = RELIC_WORK[id];
        if (work) return t('relicWorkEffect', { work: t(`work.${work}`), pct: Math.round(RELIC_WORK_BONUS * 100) });
        if (id === 'musicBox') return t('relicMoodEffect', { n: RELIC_MOOD });
        return t('relicDefenseEffect', { pct: Math.round(RELIC_DEFENSE * 100) });
    };
}

/** 遺物收藏：每種 0–3 個 */
function RelicGrid({ state }: { state: ColonyState }) {
    const t = useTranslations('Colony');
    const relicEffect = useRelicEffect();
    const total = RELICS.reduce((acc, r) => acc + state.relics[r], 0);
    const max = RELICS.length * RELIC_MAX;
    return (
        <section className={cn(CARD, 'flex flex-col gap-3 p-4')} aria-labelledby="colony-relics">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="colony-relics" className="flex items-center gap-1.5 font-semibold">
                    <Gem className="h-4 w-4 text-primary-700 dark:text-primary-400" aria-hidden />
                    {t('relicTitle')}
                </h2>
                <span className={cn('text-sm tabular-nums', MUTED)}>{total >= max ? t('relicAllDone') : t('goalProgress', { n: total, of: max })}</span>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2">
                {RELICS.map(id => {
                    const n = state.relics[id];
                    return (
                        <li key={id} className={cn('flex flex-col gap-0.5 rounded-lg border border-neutral-200 px-3 py-2 text-sm dark:border-neutral-700', n === 0 && 'opacity-60')}>
                            <span className="flex items-center justify-between gap-2">
                                <span className="font-medium">{t(`relic.${id}.name`)}</span>
                                <span className="flex gap-1" role="img" aria-label={t('goalProgress', { n, of: RELIC_MAX })}>
                                    {Array.from({ length: RELIC_MAX }, (_, i) => (
                                        <span key={i} className={cn('h-2 w-2 rounded-full', i < n ? 'bg-primary-600' : 'bg-neutral-200 dark:bg-neutral-700')} />
                                    ))}
                                </span>
                            </span>
                            <span className={cn('text-xs', MUTED)}>{relicEffect(id)}</span>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
