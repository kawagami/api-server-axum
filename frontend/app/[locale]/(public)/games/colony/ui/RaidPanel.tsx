"use client";

import { useTranslations } from 'next-intl';
import { Swords } from 'lucide-react';
import { cn } from '@/libs/cn';
import { RAID_CHOICES, RAID_LOOT, RAID_STEAL_HIDE, RAID_STEAL_LOST, TICKS_PER_HOUR, type RaidChoice } from '../engine/defs';
import { canPayRaid } from '../engine/actions';
import { defenseOf, tributeOf, winChance } from '../engine/raid';
import type { ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { CARD, MUTED } from './Shared';

const fmt = (n: number) => (Math.round(n * 10) / 10).toString();

/** 襲擊預警期間顯示在分頁上方：強度、防禦力、勝率，選應對（預設迎戰，離線時照目前的選擇結算） */
export function RaidPanel({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const raid = state.raid;
    if (!raid) return null;
    const hoursLeft = Math.max(1, Math.ceil((raid.at - state.tick) / TICKS_PER_HOUR));
    const defense = defenseOf(state);
    const pct = Math.round(winChance(defense, raid.strength) * 100);
    const tribute = tributeOf(raid.strength);
    const canPay = canPayRaid(state);

    const desc: Record<RaidChoice, string> = {
        fight: t('raidFightDesc', { pct, silver: Math.round(raid.strength * RAID_LOOT), stolen: RAID_STEAL_LOST * 100 }),
        hide: t('raidHideDesc', { stolen: RAID_STEAL_HIDE * 100 }),
        pay: canPay ? t('raidPayDesc') : t('raidPayShort', { n: tribute }),
    };

    return (
        <section className={cn(CARD, 'flex flex-col gap-3 border-red-300 p-4 dark:border-red-800')} aria-labelledby="colony-raid">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="colony-raid" className="flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-400">
                    <Swords className="h-4 w-4" aria-hidden />
                    {t('raidTitle')}
                </h2>
                <span className={cn('text-sm', MUTED)}>{t('raidArrives', { n: hoursLeft })}</span>
            </div>
            <p className="text-sm">
                {t('raidStats', { strength: fmt(raid.strength), defense: fmt(defense), pct })}
            </p>

            <fieldset className="grid gap-2 sm:grid-cols-3">
                <legend className="sr-only">{t('raidChoiceLabel')}</legend>
                {RAID_CHOICES.map(choice => {
                    const disabled = choice === 'pay' && !canPay;
                    const checked = raid.choice === choice;
                    return (
                        <label
                            key={choice}
                            className={cn(
                                'flex cursor-pointer flex-col gap-1 rounded-lg border p-3 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-primary-500',
                                checked
                                    ? 'border-primary-600 bg-primary-50 dark:border-primary-500 dark:bg-primary-950'
                                    : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800',
                                disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent dark:hover:bg-transparent',
                            )}
                        >
                            <span className="flex items-center gap-2 font-medium">
                                <input
                                    type="radio"
                                    name="colony-raid-choice"
                                    className="accent-primary-700"
                                    checked={checked}
                                    disabled={disabled}
                                    onChange={() => actions.setRaidChoice(choice)}
                                />
                                {choice === 'pay' ? t('raidChoice.pay', { n: tribute }) : t(`raidChoice.${choice}`)}
                            </span>
                            <span className={MUTED}>{desc[choice]}</span>
                        </label>
                    );
                })}
            </fieldset>
            <p className={cn('text-xs', MUTED)}>{t('raidOfflineHint')}</p>
        </section>
    );
}
