import type { LucideIcon } from 'lucide-react';

/** 四個計時卡片共用的外框；一頁多顆卡，標題一律 h2（h1 由 PageTitle 出） */
export default function TimerCard({
    title,
    icon: Icon,
    className,
    children,
}: {
    title: string;
    icon: LucideIcon;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <section className={`bg-white dark:bg-neutral-800 shadow-lg rounded-lg p-6 flex flex-col gap-4 ${className ?? ''}`}>
            <h2 className="flex items-center gap-2 text-lg font-semibold text-neutral-800 dark:text-neutral-100">
                <Icon size={20} className="text-primary-700 dark:text-primary-400" />
                {title}
            </h2>
            {children}
        </section>
    );
}

/** 卡片內動作鈕共用的尺寸 */
const BTN_BASE = "w-full px-6 py-3 font-semibold rounded-lg transition-colors";
/** 主要動作（開始、繼續、響鈴時的關閉）：實心主色 */
export const PRIMARY_BTN = `${BTN_BASE} text-white shadow-md bg-primary-700 hover:bg-primary-800`;
/**
 * 次要動作（暫停、跳過、重置、取消、停止）：中性外框。
 * 以前是黃／紅／綠實心大色塊，紅色「重置」看起來像危險操作，也跟全站主色不搭（2026-12-11 巡檢）
 */
export const SECONDARY_BTN = `${BTN_BASE} border border-neutral-300 dark:border-neutral-600 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700`;
