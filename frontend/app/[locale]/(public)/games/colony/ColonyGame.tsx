"use client";

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import PageShell from '@/components/page-shell';
import PageTitle from '@/components/page-title';
import ScrollFade from '@/components/scroll-fade';
import { cn } from '@/libs/cn';
import { ConfirmTwiceButton } from '../_shared/ConfirmTwice';
import { HowToPlayButton } from '../_shared/HowToPlay';
import { useColony } from './useColony';
import { AwaySummary } from './ui/AwaySummary';
import { BuildPanel } from './ui/BuildPanel';
import { ColonistList } from './ui/ColonistList';
import { CaravanPanel } from './ui/CaravanPanel';
import { RaidPanel } from './ui/RaidPanel';
import { ColonyLog } from './ui/ColonyLog';
import { ExpeditionPanel } from './ui/ExpeditionPanel';
import { ColonyAlerts } from './ui/ColonyAlerts';
import { ColonyScene } from './ui/ColonyScene';
import { GoalCard } from './ui/GoalCard';
import { ResearchPanel } from './ui/ResearchPanel';
import { ResourceBar } from './ui/ResourceBar';
import { CARD, MUTED } from './ui/Shared';
import { WorkMatrix } from './ui/WorkMatrix';

const TABS = ['colonists', 'work', 'build', 'research', 'expedition', 'log'] as const;
type Tab = (typeof TABS)[number];

export default function ColonyGame() {
    const t = useTranslations('Colony');
    const colony = useColony();
    const [tab, setTab] = useState<Tab>('colonists');
    const state = colony.save?.state;

    return (
        <PageShell className="flex flex-col gap-4">
            <PageTitle
                title={t('title')}
                description={t('subtitle')}
                actions={<HowToPlayButton title={t('title')} rules={t.raw('rules') as string[]} />}
            />

            {colony.status === 'loading' && (
                <div className="flex flex-col gap-4" aria-busy="true">
                    <span className="sr-only">{t('loading')}</span>
                    <div className="h-14 animate-pulse rounded-xl bg-neutral-200 dark:bg-neutral-800" />
                    <div className="h-10 animate-pulse rounded-xl bg-neutral-200 dark:bg-neutral-800" />
                    <div className="grid gap-3 sm:grid-cols-2">
                        {[0, 1].map(i => <div key={i} className="h-64 animate-pulse rounded-xl bg-neutral-200 dark:bg-neutral-800" />)}
                    </div>
                </div>
            )}

            {colony.status === 'broken' && (
                <section className={cn(CARD, 'flex flex-col items-start gap-3 p-5')} role="alert">
                    <h2 className="font-semibold">{t('brokenTitle')}</h2>
                    <p className="text-sm">{t('brokenBody')}</p>
                    <ConfirmTwiceButton label={t('reset')} armedLabel={t('resetConfirm')} onConfirm={colony.actions.reset} />
                </section>
            )}

            {colony.status === 'ready' && state && (
                <>
                    <ResourceBar state={state} />
                    <ColonyScene state={state} />
                    <ColonyAlerts state={state} />
                    {colony.saveError && (
                        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300" role="status">
                            {t('saveFailed')}
                        </p>
                    )}

                    <GoalCard state={state} actions={colony.actions} />
                    <RaidPanel state={state} actions={colony.actions} />
                    <CaravanPanel state={state} actions={colony.actions} />

                    {/* 手機英文版放不下六個分頁：右緣漸層提示還能往右滑。底色是頁面漸層，取中段的色 */}
                    <ScrollFade fadeFrom="from-neutral-100 dark:from-neutral-900">
                        <div role="tablist" aria-label={t('title')} className="flex w-max gap-1">
                            {TABS.map(id => (
                                <button
                                    key={id}
                                    type="button"
                                    role="tab"
                                    id={`colony-tab-${id}`}
                                    aria-selected={tab === id}
                                    aria-controls={`colony-panel-${id}`}
                                    onClick={() => setTab(id)}
                                    className={cn(
                                        'shrink-0 rounded-lg px-2.5 py-2 text-sm sm:px-4 font-medium transition-colors',
                                        tab === id
                                            ? 'bg-primary-700 text-white'
                                            : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800',
                                    )}
                                >
                                    {t(`tabs.${id}`)}
                                </button>
                            ))}
                        </div>
                    </ScrollFade>

                    <div role="tabpanel" id={`colony-panel-${tab}`} aria-labelledby={`colony-tab-${tab}`}>
                        {tab === 'colonists' && <ColonistList state={state} />}
                        {tab === 'work' && <WorkMatrix state={state} actions={colony.actions} />}
                        {tab === 'build' && <BuildPanel state={state} actions={colony.actions} />}
                        {tab === 'research' && <ResearchPanel state={state} actions={colony.actions} />}
                        {tab === 'expedition' && <ExpeditionPanel state={state} actions={colony.actions} />}
                        {tab === 'log' && <ColonyLog log={state.log} />}
                    </div>

                    <div className={cn('flex justify-end border-t border-neutral-200 pt-4 dark:border-neutral-700', MUTED)}>
                        <ConfirmTwiceButton label={t('reset')} armedLabel={t('resetConfirm')} onConfirm={colony.actions.reset} />
                    </div>

                    {colony.summary && <AwaySummary summary={colony.summary} onClose={colony.actions.dismissSummary} />}
                </>
            )}
        </PageShell>
    );
}
