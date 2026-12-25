import { useTranslations } from 'use-intl';
import { Loader2 } from 'lucide-react';

/// 自己斷線、正在接回座位。畫面照留，但這段時間按什麼都還沒送出去，要讓人知道
export function AvalonReconnecting() {
    const t = useTranslations('Avalon');
    return (
        <p role="status" className="flex items-center justify-center gap-2 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300">
            <Loader2 className="h-4 w-4 animate-spin" />{t('reconnecting')}
        </p>
    );
}
