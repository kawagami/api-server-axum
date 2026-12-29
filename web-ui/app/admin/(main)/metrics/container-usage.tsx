import { useMemo, useState } from "react";
import type { ContainerMetric } from "@/types";
import ChartSection, { CHART_GRID } from "./chart-section";
import MetricsTrendChart from "./metrics-trend-chart";

function size(mb: number) {
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb > 0 && mb < 10 ? 1 : 0)} MB`;
}

// 各容器用量：表格看現況與選容器，下面三張圖畫選到的那一個。
// 採樣時間跟主機指標不同（每 5 分鐘），所以不接主機圖的拖曳選區
export default function ContainerUsage({ rows, loading }: { rows: ContainerMetric[] | null; loading: boolean }) {
    const [picked, setPicked] = useState<string | null>(null);

    const { latest, newest } = useMemo(() => {
        const byName = new Map<string, ContainerMetric>();
        for (const r of rows ?? []) byName.set(r.name, r); // 由舊到新，留下的是最後一筆
        const list = [...byName.values()].sort((a, b) => b.mem_mb - a.mem_mb);
        return { latest: list, newest: rows?.at(-1)?.created_at };
    }, [rows]);

    if (rows === null || latest.length === 0) {
        return (
            <ChartSection title="各容器用量" loading={loading}>
                <p className="text-center text-neutral-500 dark:text-neutral-400 text-sm py-8">
                    {rows === null ? "容器用量讀取失敗，稍後重試" : "尚無容器用量（由 VPS 上的巡檢腳本寫入）"}
                </p>
            </ChartSection>
        );
    }

    const current = latest.find(r => r.name === picked) ?? latest[0];
    const points = (value: (r: ContainerMetric) => number) =>
        rows.filter(r => r.name === current.name).map(r => ({ t: r.created_at, v: value(r) }));

    return (
        <>
            <ChartSection title="各容器用量（點選看趨勢）" loading={loading}>
                <div className="overflow-x-auto">
                    <table className="w-full min-w-120 text-sm tabular-nums">
                        <thead className="text-xs text-neutral-500 dark:text-neutral-400">
                            <tr>
                                <th className="py-2 text-left font-medium">容器</th>
                                <th className="py-2 text-right font-medium">記憶體／上限</th>
                                <th className="py-2 text-right font-medium">swap</th>
                                <th className="py-2 text-right font-medium">CPU</th>
                                <th className="py-2 text-right font-medium">磁碟讀／寫</th>
                                <th className="py-2 text-right font-medium">重啟</th>
                            </tr>
                        </thead>
                        <tbody className="text-neutral-700 dark:text-neutral-200">
                            {latest.map(r => (
                                <tr
                                    key={r.name}
                                    className={`border-t border-neutral-200 dark:border-neutral-700 ${
                                        r.name === current.name ? "bg-neutral-100 dark:bg-neutral-800" : ""
                                    }`}
                                >
                                    <td>
                                        <button
                                            type="button"
                                            aria-pressed={r.name === current.name}
                                            onClick={() => setPicked(r.name)}
                                            className="w-full px-2 py-2 text-left font-medium hover:underline"
                                        >
                                            {r.name}
                                            {r.created_at !== newest && (
                                                <span className="ml-2 text-xs text-red-600 dark:text-red-400">沒有新資料</span>
                                            )}
                                        </button>
                                    </td>
                                    <td className="py-2 text-right">
                                        {r.mem_mb}／{r.mem_limit_mb} MB
                                        {r.mem_limit_mb > 0 && `（${Math.round((r.mem_mb / r.mem_limit_mb) * 100)}%）`}
                                    </td>
                                    <td className="py-2 text-right">{r.swap_mb} MB</td>
                                    <td className="py-2 text-right">{r.cpu_pct.toFixed(1)}%</td>
                                    <td className="py-2 text-right">
                                        {size(r.io_read_mb)}／{size(r.io_write_mb)}
                                    </td>
                                    <td className="py-2 pr-2 text-right">{r.restart_count}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <p className="mt-3 text-xs text-neutral-500 dark:text-neutral-400">
                    每 5 分鐘採樣；CPU 與磁碟讀寫是採樣間隔內的量，重啟次數在部署後歸零。
                </p>
            </ChartSection>

            <div className={CHART_GRID}>
                <ChartSection title={`${current.name} 記憶體（MB）`} loading={loading}>
                    <MetricsTrendChart
                        title={`${current.name} 記憶體趨勢`}
                        yMax={current.mem_limit_mb || undefined}
                        points={points(r => r.mem_mb)}
                    />
                </ChartSection>
                <ChartSection title={`${current.name} CPU（%）`} loading={loading}>
                    <MetricsTrendChart
                        title={`${current.name} CPU 趨勢`}
                        points={points(r => r.cpu_pct)}
                        format={v => `${v.toFixed(1)}%`}
                    />
                </ChartSection>
                <ChartSection title={`${current.name} 磁碟讀寫（MB）`} loading={loading}>
                    <MetricsTrendChart
                        title={`${current.name} 磁碟讀寫趨勢`}
                        points={points(r => r.io_read_mb + r.io_write_mb)}
                    />
                </ChartSection>
            </div>
        </>
    );
}
