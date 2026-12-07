"use client";

import { useTranslations } from 'next-intl';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/libs/cn';
import { RESEARCH, SEASON_DAYS } from '../engine/defs';
import { seasonOf, type ColonyState } from '../engine/state';
import { foodOutlook } from '../engine/step';

interface Alert {
    id: string;
    text: string;
    severe?: boolean;
}

/** 回來時一眼看到要處理什麼（最多 MAX 則）：糧食（只取最嚴重的一則）→ 床不夠 → 研究台空著 */
const MAX = 2;

function useAlerts(state: ColonyState): Alert[] {
    const t = useTranslations('Colony');
    const out: Alert[] = [];

    const f = foodOutlook(state);
    if (f.weak > 0) out.push({ id: 'food', text: t('foodWeak', { n: f.weak }), severe: true });
    else if (f.noFarmer) out.push({ id: 'food', text: t('foodNoFarmer') });
    else if (f.daysLeft < 3) out.push({ id: 'food', text: t('foodLow', { n: Math.max(1, Math.floor(f.daysLeft)) }) });
    else if (seasonOf(state.tick) === 'autumn' && f.growWinter < f.need && f.stock < (f.need - f.growWinter) * SEASON_DAYS) {
        out.push({ id: 'food', text: t('foodWinter') });
    }

    // 「蓋 3 張床」目標還沒完成時目標卡已經在講了，不重複
    const floor = state.colonists.filter(c => !c.away).length - state.buildings.bed;
    if (floor > 0 && state.goalsDone.includes('beds')) out.push({ id: 'beds', text: t('alertBeds', { n: floor }) });

    const { done, current } = state.research;
    if (state.buildings.researchBench > 0 && current === null && done.length < RESEARCH.length) {
        out.push({ id: 'research', text: t('alertResearch') });
    }
    return out.slice(0, MAX);
}

export function ColonyAlerts({ state }: { state: ColonyState }) {
    const alerts = useAlerts(state);
    if (alerts.length === 0) return null;
    return (
        <ul className="flex flex-col gap-2" role="status">
            {alerts.map(a => (
                <li
                    key={a.id}
                    className={cn(
                        'flex items-start gap-2 rounded-lg border px-3 py-2 text-sm',
                        a.severe
                            ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300'
                            : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300',
                    )}
                >
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    {a.text}
                </li>
            ))}
        </ul>
    );
}
