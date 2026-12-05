"use client";

import { useCallback, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { getGamesOverview } from "@/libs/admin-queries";
import type { GameOverview } from "@/types";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import PageHeader from "@/components/admin/page-header";
import usePolling from "@/hooks/usePolling";

const POLL_INTERVAL_MS = 7000;

// 遊戲代號對照（後端決定清單，查不到 fallback 顯示原字串）
const GAME_LABELS: Record<string, { name: string; type: string }> = {
    chess: { name: "象棋", type: "2 人回合制" },
    gomoku: { name: "五子棋", type: "2 人回合制" },
    banqi: { name: "暗棋翻棋", type: "2 人回合制" },
    western_chess: { name: "西洋棋", type: "2 人回合制" },
    go: { name: "圍棋", type: "2 人回合制" },
    avalon: { name: "阿瓦隆", type: "N 人社交推理" },
    farm: { name: "農場經營", type: "N 人 worker-placement" },
};

function isIdle(g: GameOverview): boolean {
    return g.waiting === 0 && g.playing === 0 && g.players_in_game === 0 && g.queued === 0 && g.lobby === 0;
}

export default function GamesOverview({ initial }: { initial: GameOverview[] }) {
    const [rows, setRows] = useState<GameOverview[]>(initial);
    const [refreshing, setRefreshing] = useState(false);
    const [autoRefresh, setAutoRefresh] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        setRefreshing(true);
        try {
            const data = await getGamesOverview();
            setRows(data);
            setError(null);
        } catch {
            setError("讀取失敗，稍後重試");
        } finally {
            setRefreshing(false);
        }
    }, []);

    // 分頁在背景時不打，切回來若已過期就補一次
    usePolling(refresh, POLL_INTERVAL_MS, autoRefresh);

    const totalInGame = rows.reduce((sum, g) => sum + g.players_in_game, 0);

    return (
        <div className="flex flex-col gap-4">
            <PageHeader
                title="對局總覽"
                actions={
                    <>
                        <label className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400 cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={autoRefresh}
                                onChange={(e) => setAutoRefresh(e.target.checked)}
                                className="accent-primary-600"
                            />
                            自動更新（每 {POLL_INTERVAL_MS / 1000} 秒）
                        </label>
                        {/* 不用 disabled：自動更新每 7 秒會讓按鈕閃一次停用，鍵盤焦點停在上面就掉到 body */}
                        <button
                            onClick={() => { if (!refreshing) void refresh(); }}
                            aria-busy={refreshing || undefined}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-primary-700 hover:bg-primary-800 aria-busy:opacity-50 text-white text-sm font-medium rounded-sm transition-colors"
                        >
                            {refreshing
                                ? <Loader2 className="w-4 h-4 animate-spin" />
                                : <RefreshCw className="w-4 h-4" />}
                            重新整理
                        </button>
                    </>
                }
            />

            <div className="text-sm text-neutral-600 dark:text-neutral-400">
                目前在對局中的人數：
                <span className="font-semibold text-primary-700 dark:text-primary-400 ml-1">
                    {totalInGame}
                </span>
                {error && <span className="ml-3 text-red-600 dark:text-red-400">{error}</span>}
            </div>

            <div className="bg-white dark:bg-neutral-900 shadow-lg rounded-lg overflow-hidden">
                <div className="overflow-x-auto">
                <AdminTable>
                    <thead>
                        <AdminHeadRow>
                            <AdminTh>遊戲</AdminTh>
                            {/* 手機上七欄擠不下、遊戲名被壓成一行一字：類型欄藏起來 */}
                            <AdminTh className="hidden sm:table-cell">類型</AdminTh>
                            <AdminTh>進行中（桌）</AdminTh>
                            <AdminTh>對局人數</AdminTh>
                            <AdminTh>等待中（桌）</AdminTh>
                            <AdminTh>排隊</AdminTh>
                            <AdminTh>大廳</AdminTh>
                        </AdminHeadRow>
                    </thead>
                    <tbody>
                        {rows.length === 0 ? (
                            <AdminEmptyRow colSpan={7}>目前沒有對局資料</AdminEmptyRow>
                        ) : (
                            rows.map((g) => {
                                const meta = GAME_LABELS[g.game];
                                const idle = isIdle(g);
                                const dim = idle ? "text-neutral-500 dark:text-neutral-400" : "";
                                return (
                                    <AdminRow key={g.game}>
                                        <AdminTd className={`font-medium whitespace-nowrap ${dim}`}>
                                            {meta?.name ?? g.game}
                                        </AdminTd>
                                        <AdminTd className={`hidden sm:table-cell text-sm ${dim || "text-neutral-500 dark:text-neutral-400"}`}>
                                            {meta?.type ?? "—"}
                                        </AdminTd>
                                        <AdminTd className={dim}>{g.playing}</AdminTd>
                                        <AdminTd className={dim}>{g.players_in_game}</AdminTd>
                                        <AdminTd className={dim}>{g.waiting}</AdminTd>
                                        <AdminTd className={dim}>
                                            {meta?.type.startsWith("N 人") ? "—" : g.queued}
                                        </AdminTd>
                                        <AdminTd className={dim}>{g.lobby}</AdminTd>
                                    </AdminRow>
                                );
                            })
                        )}
                    </tbody>
                </AdminTable>
                </div>
            </div>

            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                數字為記憶體即時快照，伺服器重啟後歸零；匿名對戰，無玩家身份 / 盤面。
            </p>
        </div>
    );
}
