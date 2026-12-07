"use client";

import { useTranslations } from 'next-intl';
import Modal from '@/components/modal';
import { cn } from '@/libs/cn';
import type { AwaySummary as Summary } from '../engine/advance';
import { BUILDINGS, RESOURCES, TICKS_PER_DAY } from '../engine/defs';
import { useLogText } from './ColonyLog';
import { MUTED } from './Shared';

/** 列出的事件上限（太久沒來時日誌可能有上百筆升級） */
const EVENT_LIMIT = 12;

export function AwaySummary({ summary, onClose }: { summary: Summary; onClose: () => void }) {
    const t = useTranslations('Colony');
    const text = useLogText();
    const totalMin = Math.floor(summary.realMs / 60000);
    const real = totalMin >= 60
        ? t('away.hoursMinutes', { h: Math.floor(totalMin / 60), m: totalMin % 60 })
        : t('away.minutes', { m: totalMin });
    const days = (summary.ticks / TICKS_PER_DAY).toFixed(1);
    const resources = RESOURCES.map(r => ({ r, d: Math.trunc(summary.resources[r]) })).filter(x => x.d !== 0);
    const built = BUILDINGS.filter(b => summary.built[b]);
    // 照時間順序講故事；太多就只留最近的
    const events = summary.events.slice(-EVENT_LIMIT);
    const hidden = summary.events.length - events.length;
    const totals = useTotals(summary);
    const nothing = resources.length === 0 && built.length === 0 && events.length === 0 && totals.length === 0 && summary.levelUps === 0;

    return (
        <Modal label={t('away.title')} onClose={onClose} size="md" surface="public" backdrop="blur" className="flex max-h-[80vh] flex-col gap-4 overflow-y-auto p-5">
            <div>
                <h2 className="text-lg font-bold text-neutral-800 dark:text-neutral-100">{t('away.title')}</h2>
                <p className={cn('text-sm', MUTED)}>{t('away.elapsed', { real, days })}</p>
                {summary.capped && <p className="mt-1 text-sm text-amber-700 dark:text-amber-400">{t('away.capped')}</p>}
            </div>

            {nothing && <p className="text-sm">{t('away.nothing')}</p>}

            {resources.length > 0 && (
                <Section title={t('away.resources')}>
                    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                        {resources.map(({ r, d }) => (
                            <li key={r} className="flex justify-between gap-2">
                                <span>{t(`res.${r}`)}</span>
                                <span className={cn('tabular-nums font-medium', d < 0 ? 'text-red-600 dark:text-red-400' : 'text-primary-700 dark:text-primary-400')}>
                                    {d > 0 ? `+${d}` : d}
                                </span>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}

            {built.length > 0 && (
                <Section title={t('away.built')}>
                    <p className="text-sm">{built.map(b => `${t(`building.${b}.name`)} ×${summary.built[b]}`).join(t('sep'))}</p>
                </Section>
            )}

            {(events.length > 0 || totals.length > 0 || summary.levelUps > 0) && (
                <Section title={t('away.events')}>
                    {totals.length > 0 && (
                        <ul className="mb-2 flex flex-col gap-0.5 text-sm font-medium">
                            {totals.map(line => <li key={line}>{line}</li>)}
                        </ul>
                    )}
                    {hidden > 0 && <p className={cn('mb-1 text-xs', MUTED)}>{t('away.more', { n: hidden })}</p>}
                    {events.length > 0 && (
                        <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
                            {events.map(e => <li key={e.seq}>{text(e)}</li>)}
                        </ul>
                    )}
                    {summary.levelUps > 0 && <p className={cn('mt-1 text-sm', MUTED)}>{t('away.levelUps', { n: summary.levelUps })}</p>}
                    {summary.eventsTruncated && <p className={cn('mt-1 text-xs', MUTED)}>{t('away.truncated')}</p>}
                </Section>
            )}

            <button
                type="button"
                data-autofocus
                onClick={onClose}
                className="self-end rounded-lg bg-primary-700 px-4 py-2 font-medium text-white transition-colors hover:bg-primary-800"
            >
                {t('away.close')}
            </button>
        </Modal>
    );
}

/** 合併過的統計（遠征、擊退襲擊、商隊收購貨品），找到的遺物單獨一行，重複的寫 ×n */
function useTotals(summary: Summary): string[] {
    const t = useTranslations('Colony');
    const lines: string[] = [];
    const exp = summary.expeditions;
    if (exp) {
        lines.push(t('away.expeditions', { trips: exp.trips, won: exp.won, silver: exp.silver }));
        if (exp.relics.length > 0) {
            const counts = new Map<string, number>();
            for (const r of exp.relics) counts.set(r, (counts.get(r) ?? 0) + 1);
            const names = [...counts].map(([r, n]) => n > 1 ? `${t(`relic.${r}.name`)} ×${n}` : t(`relic.${r}.name`));
            lines.push(t('away.expeditionRelics', { relics: names.join(t('sep')) }));
        }
    }
    if (summary.raidsWon) lines.push(t('away.raidsWon', { n: summary.raidsWon.count, silver: summary.raidsWon.silver }));
    if (summary.goodsSold) lines.push(t('away.goodsSold', { goods: summary.goodsSold.goods, silver: summary.goodsSold.silver }));
    return lines;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section>
            <h3 className={cn('mb-1 text-xs font-semibold', MUTED)}>{title}</h3>
            {children}
        </section>
    );
}
