import { Loader2 } from "lucide-react";

/** 圖表兩欄並排（窄螢幕一欄）；總數是奇數時最後一張佔滿整列 */
export const CHART_GRID = "grid gap-6 lg:grid-cols-2 lg:[&>*:last-child:nth-child(odd)]:col-span-2";

export default function ChartSection({
    title,
    loading,
    className = "",
    children,
}: {
    title: string;
    loading: boolean;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <section className={`min-w-0 bg-white dark:bg-neutral-900 rounded-lg shadow-sm border border-neutral-200 dark:border-neutral-700 p-5 ${className}`}>
            <div className="flex items-center justify-between mb-4">
                <h2 className="font-semibold text-sm text-neutral-700 dark:text-neutral-200">
                    {title}
                </h2>
                {loading && <Loader2 size={16} className="animate-spin text-neutral-400" />}
            </div>
            {children}
        </section>
    );
}
