"use client";

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/libs/cn';
import { dayOf, type LogEntry, type LogKind } from '../engine/state';
import { CARD, clockOf, MUTED } from './Shared';

/** 日誌一筆轉成目前語系的文字（「你不在的時候」也用這支） */
export function useLogText() {
    const t = useTranslations('Colony');
    const list = new Intl.ListFormat(useLocale(), { type: 'conjunction' });
    return (e: LogEntry): string => {
        switch (e.kind) {
            case 'founded':
                return t('log.founded', { names: list.format(e.names) });
            case 'built':
            case 'buildBlocked':
                return t(`log.${e.kind}`, { building: t(`building.${e.building}.name`) });
            case 'levelUp':
                return t('log.levelUp', { name: e.name, work: e.skill === 'combat' ? t('skillCombat') : t(`work.${e.skill}`), level: e.level });
            case 'effectStart':
                return t(`log.${e.effect}Start`);
            case 'seasonStart':
                return t(`log.season.${e.season}`);
            case 'researchDone':
                return t('log.researchDone', { research: t(`research.${e.research}.name`) });
            case 'caravanArrive':
            case 'caravanLeave':
                return t(`log.${e.kind}`);
            case 'goalDone':
                return t('log.goalDone', { goal: t(`goal.${e.goal}.name`) });
            case 'recruited':
                return t('log.recruited', { name: e.name });
            case 'expeditionStart':
                return t('log.expeditionStart', { names: list.format(e.names), place: t(`expedition.${e.expedition}.name`) });
            case 'expeditionReturn': {
                const place = t(`expedition.${e.expedition}.name`);
                const parts = [e.success ? t('log.expeditionWon', { place, silver: e.silver }) : t('log.expeditionLost', { place })];
                if (e.relics.length > 0) parts.push(t('log.expeditionRelics', { relics: list.format(e.relics.map(r => t(`relic.${r}.name`))) }));
                if (e.injured.length > 0) parts.push(t('log.expeditionInjured', { names: list.format(e.injured) }));
                if (e.again) parts.push(t('log.expeditionAgain'));
                return parts.join(t('logSep'));
            }
            case 'relicBought':
                return t('log.relicBought', { relic: t(`relic.${e.relic}.name`), silver: e.silver });
            case 'goodsSold':
                return t('log.goodsSold', { goods: e.goods, silver: e.silver });
            case 'raidWarning':
                return t('log.raidWarning', { strength: e.strength });
            case 'raidWon':
                return e.injured.length > 0
                    ? t('log.raidWonInjured', { silver: e.silver, names: list.format(e.injured) })
                    : t('log.raidWon', { silver: e.silver });
            case 'raidLost':
                return e.injured.length > 0
                    ? t('log.raidLostInjured', { stolen: e.stolen, names: list.format(e.injured) })
                    : t('log.raidLost', { stolen: e.stolen });
            case 'raidHid':
                return t('log.raidHid', { stolen: e.stolen });
            case 'raidPaid':
                return t('log.raidPaid', { silver: e.silver });
            case 'effectEnd':
                return t(`log.${e.effect}End`);
            case 'breakStart':
            case 'breakEnd':
            case 'weak':
            case 'wanderer':
            case 'sickStart':
            case 'sickEnd':
            case 'injuredEnd':
                return t(`log.${e.kind}`, { name: e.name });
        }
    };
}

const FILTERS = ['all', 'events', 'build', 'colonists'] as const;
type Filter = (typeof FILTERS)[number];

const CATEGORY: Record<LogKind, Exclude<Filter, 'all'>> = {
    founded: 'events',
    wanderer: 'events',
    effectStart: 'events',
    effectEnd: 'events',
    sickStart: 'events',
    sickEnd: 'events',
    seasonStart: 'events',
    caravanArrive: 'events',
    caravanLeave: 'events',
    raidWarning: 'events',
    goalDone: 'events',
    recruited: 'events',
    raidWon: 'events',
    raidLost: 'events',
    raidHid: 'events',
    raidPaid: 'events',
    expeditionStart: 'events',
    expeditionReturn: 'events',
    relicBought: 'events',
    goodsSold: 'events',
    researchDone: 'build',
    built: 'build',
    buildBlocked: 'build',
    levelUp: 'colonists',
    breakStart: 'colonists',
    breakEnd: 'colonists',
    weak: 'colonists',
    injuredEnd: 'colonists',
};

/** 壞消息標紅 */
function isBad(e: LogEntry): boolean {
    switch (e.kind) {
        case 'breakStart':
        case 'weak':
        case 'sickStart':
        case 'raidWarning':
        case 'raidLost':
        case 'raidHid':
            return true;
        case 'expeditionReturn':
            return !e.success;
        case 'effectStart':
            return e.effect === 'coldSnap';
        default:
            return false;
    }
}

export function ColonyLog({ log }: { log: LogEntry[] }) {
    const t = useTranslations('Colony');
    const text = useLogText();
    const [filter, setFilter] = useState<Filter>('all');
    const shown = [...log].reverse().filter(e => filter === 'all' || CATEGORY[e.kind] === filter);

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('logFilterLabel')}>
                {FILTERS.map(f => (
                    <button
                        key={f}
                        type="button"
                        aria-pressed={filter === f}
                        onClick={() => setFilter(f)}
                        className={cn(
                            'rounded-full border px-3 py-1 text-xs transition-colors',
                            filter === f
                                ? 'border-primary-700 bg-primary-700 text-white'
                                : 'border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700',
                        )}
                    >
                        {t(`logFilter.${f}`)}
                    </button>
                ))}
            </div>

            {shown.length === 0 ? (
                <p className={cn('py-8 text-center', MUTED)}>{t('logEmpty')}</p>
            ) : (
                <ol className={cn(CARD, 'flex flex-col divide-y divide-neutral-100 dark:divide-neutral-700')}>
                    {shown.map(e => (
                        <li key={e.seq} className="flex gap-3 px-4 py-2 text-sm">
                            <span className={cn('shrink-0 tabular-nums', MUTED)}>{t('dayTime', { day: dayOf(e.tick), time: clockOf(e.tick) })}</span>
                            <span className={cn(isBad(e) && 'text-red-600 dark:text-red-400')}>{text(e)}</span>
                        </li>
                    ))}
                </ol>
            )}
        </div>
    );
}
