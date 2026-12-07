"use client";

import { useTranslations } from 'next-intl';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/libs/cn';
import { SEASON_DAYS } from '../engine/defs';
import { seasonOf, type ColonyState } from '../engine/state';
import { foodOutlook } from '../engine/step';

/** 糧食警告（只顯示最嚴重的一則）：有人餓昏 → 沒人種田 → 存糧快見底 → 秋天預估撐不過冬天 */
export function FoodAlert({ state }: { state: ColonyState }) {
    const t = useTranslations('Colony');
    const f = foodOutlook(state);
    const season = seasonOf(state.tick);
    let message: string | null = null;
    let severe = false;
    if (f.weak > 0) {
        message = t('foodWeak', { n: f.weak });
        severe = true;
    } else if (f.noFarmer) {
        message = t('foodNoFarmer');
    } else if (f.daysLeft < 3) {
        message = t('foodLow', { n: Math.max(1, Math.floor(f.daysLeft)) });
    } else if (season === 'autumn' && f.growWinter < f.need && f.stock < (f.need - f.growWinter) * SEASON_DAYS) {
        message = t('foodWinter');
    }
    if (!message) return null;

    return (
        <p
            role="status"
            className={cn(
                'flex items-start gap-2 rounded-lg border px-3 py-2 text-sm',
                severe
                    ? 'border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300'
                    : 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300',
            )}
        >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {message}
        </p>
    );
}
