import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import useDialog from '@/hooks/useDialog';
import { cn } from '@/libs/cn';

/// 任務揭曉與刺殺演出共用的全螢幕黑幕：點畫面、按鈕或 Esc 都能跳過
export function AvalonOverlay({ label, clickable = true, className, onDone, children }: {
    label: string; clickable?: boolean; className: string; onDone: () => void; children: ReactNode;
}) {
    const t = useTranslations('Avalon');
    const ref = useDialog<HTMLDivElement>(true, onDone);
    return (
        <div ref={ref} role="dialog" aria-modal="true" aria-label={label} onClick={() => { if (clickable) onDone(); }}
            className={cn('avalon-dark fixed inset-0 z-50 flex flex-col items-center justify-center gap-5 overflow-hidden p-4 text-white', className)}>
            {children}
            <button type="button" onClick={onDone} className="relative min-h-11 rounded-lg px-4 text-sm text-neutral-300 transition-colors hover:text-white">
                {t('skip')}
            </button>
        </div>
    );
}
