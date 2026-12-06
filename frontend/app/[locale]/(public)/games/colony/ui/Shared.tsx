"use client";

import { useEffect, useState } from 'react';
import { cn } from '@/libs/cn';
import { minuteOfDay } from '../engine/state';

export const CARD = 'rounded-xl border border-neutral-200 bg-white shadow-sm dark:border-neutral-700 dark:bg-neutral-800';
export const MUTED = 'text-neutral-500 dark:text-neutral-400';

/** 遊戲內時間 HH:MM */
export function clockOf(tick: number): string {
    const m = minuteOfDay(tick);
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** 資源顯示一律無條件捨去（內部是小數） */
export const amount = (n: number) => Math.floor(n + 1e-9);

/** 0–100 的橫條 */
export function Meter({ label, value, tone = 'primary' }: { label: string; value: number; tone?: 'primary' | 'warn' }) {
    const v = Math.max(0, Math.min(100, value));
    return (
        <div className="flex items-center gap-2 text-xs">
            <span className={cn('w-12 shrink-0', MUTED)}>{label}</span>
            <div
                className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700"
                role="meter"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(v)}
            >
                <div
                    className={cn('h-full rounded-full', tone === 'warn' ? 'bg-amber-500' : 'bg-primary-600')}
                    style={{ width: `${v}%` }}
                />
            </div>
            <span className="w-7 shrink-0 text-right tabular-nums">{Math.round(v)}</span>
        </div>
    );
}

/** 前台破壞性操作「按兩次」：第一次上膛，3 秒沒再按自動取消 */
export function ConfirmTwiceButton({ label, armedLabel, onConfirm }: { label: string; armedLabel: string; onConfirm: () => void }) {
    const [armed, setArmed] = useState(false);

    useEffect(() => {
        if (!armed) return;
        const id = setTimeout(() => setArmed(false), 3000);
        return () => clearTimeout(id);
    }, [armed]);

    return (
        <button
            type="button"
            onClick={() => {
                if (!armed) {
                    setArmed(true);
                    return;
                }
                setArmed(false);
                onConfirm();
            }}
            className={cn(
                'rounded-lg border px-3 py-1.5 text-sm transition-colors',
                armed
                    ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                    : 'border-neutral-300 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700',
            )}
        >
            {armed ? armedLabel : label}
        </button>
    );
}
