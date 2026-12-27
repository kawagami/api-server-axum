import { Loader2 } from "lucide-react";

export default function ChartSection({
    title,
    loading,
    children,
}: {
    title: string;
    loading: boolean;
    children: React.ReactNode;
}) {
    return (
        <section className="bg-white dark:bg-neutral-900 rounded-lg shadow-sm border border-neutral-200 dark:border-neutral-700 p-5">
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
