"use client";

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import ScrollFade from '@/components/scroll-fade';
import { cn } from '@/libs/cn';
import { PUBLIC_INPUT } from '@/libs/input-styles';
import { PRIORITY_VALUES, RESOURCES, TARGET_UNLIMITED, WORKS, type Priority, type ResourceId, type WorkId } from '../engine/defs';
import { capFor, type ColonyState } from '../engine/state';
import type { ColonyActions } from '../useColony';
import { CARD, MUTED } from './Shared';

/** 點一下切到下一個值：1 → 2 → 3 → 4 → 不做 → 1 */
function nextPriority(p: Priority): Priority {
    return PRIORITY_VALUES[(PRIORITY_VALUES.indexOf(p) + 1) % PRIORITY_VALUES.length];
}

const CELL_TONE: Record<Priority, string> = {
    1: 'bg-primary-700 text-white hover:bg-primary-800',
    2: 'bg-primary-200 text-primary-900 hover:bg-primary-300 dark:bg-primary-800 dark:text-primary-50 dark:hover:bg-primary-700',
    3: 'bg-primary-100 text-primary-900 hover:bg-primary-200 dark:bg-primary-900 dark:text-primary-100 dark:hover:bg-primary-800',
    4: 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-600',
    0: 'bg-transparent text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-700',
};

export function WorkMatrix({ state, actions }: { state: ColonyState; actions: ColonyActions }) {
    const t = useTranslations('Colony');
    const label = (p: Priority) => (p === 0 ? t('priorityNone') : String(p));

    return (
        <div className="flex flex-col gap-4">
            <section className={cn(CARD, 'flex flex-col gap-3 p-4')}>
                <p className={cn('text-sm', MUTED)}>{t('workHint')}</p>
                <ScrollFade>
                    <table className="w-full min-w-xl border-separate border-spacing-1 text-sm">
                        <thead>
                            <tr>
                                <th scope="col" className={cn('text-left text-xs font-semibold', MUTED)}>{t('colonist')}</th>
                                {WORKS.map(w => (
                                    <th key={w} scope="col" className={cn('text-center text-xs font-semibold', MUTED)}>{t(`work.${w}`)}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {state.colonists.map(c => (
                                <tr key={c.id}>
                                    <th scope="row" className="whitespace-nowrap pr-2 text-left font-medium">{c.name}</th>
                                    {WORKS.map((w: WorkId) => {
                                        const p = c.priorities[w];
                                        return (
                                            <td key={w} className="p-0">
                                                <button
                                                    type="button"
                                                    onClick={() => actions.setPriority(c.id, w, nextPriority(p))}
                                                    aria-label={t('priorityAria', { name: c.name, work: t(`work.${w}`), value: label(p) })}
                                                    className={cn('h-10 w-full min-w-12 rounded-md font-semibold tabular-nums transition-colors', CELL_TONE[p])}
                                                >
                                                    {p === 0 ? '—' : p}
                                                </button>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </ScrollFade>
            </section>

            <section className={cn(CARD, 'flex flex-col gap-3 p-4')} aria-labelledby="colony-targets">
                <div>
                    <h2 id="colony-targets" className="font-semibold">{t('targets')}</h2>
                    <p className={cn('text-sm', MUTED)}>{t('targetsHint')}</p>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
                    {RESOURCES.filter(res => res !== 'silver').map(res => (
                        <TargetInput
                            key={res}
                            label={t(`res.${res}`)}
                            value={state.targets[res]}
                            cap={capFor(state, res)}
                            placeholder={t('targetUnlimited')}
                            onCommit={v => actions.setTarget(res as ResourceId, v)}
                        />
                    ))}
                </div>
            </section>
        </div>
    );
}

/** 打字時先存草稿，離開欄位或按 Enter 才寫入（每秒的模擬重繪不會打斷輸入）。清空 = 不限 */
function TargetInput({ label, value, cap, placeholder, onCommit }: {
    label: string; value: number; cap: number; placeholder: string; onCommit: (v: number) => void;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    const commit = () => {
        if (draft === null) return;
        onCommit(draft.trim() === '' ? TARGET_UNLIMITED : Number(draft));
        setDraft(null);
    };

    return (
        <label className="flex flex-col gap-1 text-sm">
            <span className={MUTED}>{label}</span>
            <input
                type="number"
                inputMode="numeric"
                min={0}
                max={TARGET_UNLIMITED}
                placeholder={placeholder}
                value={draft ?? (value >= TARGET_UNLIMITED ? '' : String(value))}
                onChange={e => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={e => { if (e.key === 'Enter') commit(); }}
                className={cn(PUBLIC_INPUT, 'w-full tabular-nums', value > cap && value < TARGET_UNLIMITED && draft === null && 'text-neutral-500 dark:text-neutral-400')}
            />
        </label>
    );
}
