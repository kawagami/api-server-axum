"use client";

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Minus, Plus } from 'lucide-react';
import Modal from '@/components/modal';
import { cn } from '@/libs/cn';
import { PERK_DEFS, PERKS, type PerkId } from '../engine/defs';
import { buysCost, legacyEarned, type PerkBuys } from '../engine/legacy';
import type { ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { MUTED } from './Shared';

const STEP_BTN = 'flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-300 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-600 dark:hover:bg-neutral-700';

/** 到新的荒地：列出這局換到的傳承點數，挑永久加成，按「出發」開新局（對話框本身就是確認步驟） */
export function LegacyDialog({ state, actions, onClose }: { state: ColonyState; actions: ColonyActions; onClose: () => void }) {
    const t = useTranslations('Colony');
    const [buys, setBuys] = useState<PerkBuys>({});
    const earned = legacyEarned(state);
    const available = state.legacy.points + earned.total;
    const left = available - buysCost(buys);
    const change = (p: PerkId, d: number) => setBuys(b => ({ ...b, [p]: Math.max(0, (b[p] ?? 0) + d) }));

    return (
        <Modal label={t('legacy.title')} onClose={onClose} size="md" surface="public" backdrop="blur" className="flex max-h-[85vh] flex-col gap-4 overflow-y-auto p-5">
            <div>
                <h2 className="text-lg font-bold text-neutral-800 dark:text-neutral-100">{t('legacy.title')}</h2>
                <p className={cn('mt-1 text-sm', MUTED)}>{t('legacy.body')}</p>
            </div>

            <section>
                <h3 className={cn('mb-1 text-xs font-semibold', MUTED)}>{t('legacy.earned')}</h3>
                <ul className="flex flex-col gap-0.5 text-sm">
                    <li>{t('legacy.earnedBell', { n: earned.bellTower })}</li>
                    <li>{t('legacy.earnedRelics', { count: earned.relicCount, n: earned.relics })}</li>
                    <li>{t('legacy.earnedSilver', { silver: Math.floor(state.resources.silver), n: earned.silver })}</li>
                    {state.legacy.points > 0 && <li>{t('legacy.carried', { n: state.legacy.points })}</li>}
                </ul>
                <p className="mt-1 font-semibold">{t('legacy.available', { n: available })}</p>
            </section>

            <section>
                <h3 className={cn('mb-1 text-xs font-semibold', MUTED)}>{t('legacy.perks')}</h3>
                <ul className="flex flex-col gap-2">
                    {PERKS.map(p => {
                        const { cost, max } = PERK_DEFS[p];
                        const owned = state.legacy.perks[p];
                        const n = buys[p] ?? 0;
                        const name = t(`legacy.perk.${p}.name`);
                        return (
                            <li key={p} className="flex items-center gap-3 rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-700">
                                <div className="min-w-0 flex-1">
                                    <p className="text-sm font-medium">
                                        {name}
                                        <span className={cn('ml-2 whitespace-nowrap text-xs font-normal tabular-nums', MUTED)}>{t('legacy.level', { n: owned + n, max })}</span>
                                    </p>
                                    <p className={cn('text-xs', MUTED)}>{t(`legacy.perk.${p}.desc`)}</p>
                                    <p className={cn('text-xs tabular-nums', MUTED)}>{t('legacy.cost', { n: cost })}</p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                    <button type="button" className={STEP_BTN} disabled={n === 0} onClick={() => change(p, -1)} aria-label={t('legacy.less', { name })}>
                                        <Minus className="h-4 w-4" aria-hidden />
                                    </button>
                                    <span className="w-4 text-center text-sm font-semibold tabular-nums" aria-hidden>{n}</span>
                                    <button type="button" className={STEP_BTN} disabled={owned + n >= max || cost > left} onClick={() => change(p, 1)} aria-label={t('legacy.more', { name })}>
                                        <Plus className="h-4 w-4" aria-hidden />
                                    </button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
                <p className="mt-2 text-sm" aria-live="polite">{t('legacy.left', { n: left })}</p>
            </section>

            <div className="flex justify-end gap-2">
                <button type="button" data-autofocus onClick={onClose} className="rounded-lg px-4 py-2 font-medium text-neutral-700 transition-colors hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-700">
                    {t('legacy.cancel')}
                </button>
                <button
                    type="button"
                    onClick={() => { actions.newSettlement(buys); onClose(); }}
                    className="rounded-lg bg-primary-700 px-4 py-2 font-medium text-white transition-colors hover:bg-primary-800"
                >
                    {t('legacy.confirm', { n: state.legacy.generation + 1 })}
                </button>
            </div>
        </Modal>
    );
}

/** 第 2 片荒地起，目標卡下面列出目前有的傳承加成 */
export function useLegacyLine(state: ColonyState): string | null {
    const t = useTranslations('Colony');
    const { generation, perks } = state.legacy;
    if (generation <= 1 && PERKS.every(p => perks[p] === 0)) return null;
    const owned = PERKS.filter(p => perks[p] > 0).map(p => `${t(`legacy.perk.${p}.name`)} ×${perks[p]}`);
    return t('legacy.line', { n: generation, perks: owned.length > 0 ? owned.join(t('sep')) : t('legacy.none') });
}
