"use client";

import { useEffect, useState } from 'react';
import { cn } from '@/libs/cn';

/** 前台破壞性操作「按兩次」：第一次上膛，3 秒沒再按自動取消 */
export function useConfirmTwice(onConfirm: () => void): { armed: boolean; press: () => void } {
    const [armed, setArmed] = useState(false);

    useEffect(() => {
        if (!armed) return;
        const id = setTimeout(() => setArmed(false), 3000);
        return () => clearTimeout(id);
    }, [armed]);

    const press = () => {
        setArmed(!armed);
        if (armed) onConfirm();
    };
    return { armed, press };
}

export function ConfirmTwiceButton({ label, armedLabel, onConfirm }: { label: string; armedLabel: string; onConfirm: () => void }) {
    const { armed, press } = useConfirmTwice(onConfirm);

    return (
        <button
            type="button"
            onClick={press}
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
