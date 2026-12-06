"use client";

import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/libs/cn';
import { dayOf, type LogEntry } from '../engine/state';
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
                return t('log.levelUp', { name: e.name, work: t(`work.${e.work}`), level: e.level });
            case 'breakStart':
            case 'breakEnd':
            case 'weak':
                return t(`log.${e.kind}`, { name: e.name });
        }
    };
}

export function ColonyLog({ log }: { log: LogEntry[] }) {
    const t = useTranslations('Colony');
    const text = useLogText();

    if (log.length === 0) return <p className={cn('py-8 text-center', MUTED)}>{t('logEmpty')}</p>;

    return (
        <ol className={cn(CARD, 'flex flex-col divide-y divide-neutral-100 dark:divide-neutral-700')}>
            {[...log].reverse().map(e => (
                <li key={e.seq} className="flex gap-3 px-4 py-2 text-sm">
                    <span className={cn('shrink-0 tabular-nums', MUTED)}>{t('dayTime', { day: dayOf(e.tick), time: clockOf(e.tick) })}</span>
                    <span className={cn(e.kind === 'breakStart' || e.kind === 'weak' ? 'text-red-600 dark:text-red-400' : '')}>{text(e)}</span>
                </li>
            ))}
        </ol>
    );
}
