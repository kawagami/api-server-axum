import { useCallback, useEffect, useState } from "react";
import { useWsContext } from "@/libs/ws-context";
import { useWsSubscribe } from "@/hooks/useWsSubscribe";
import { getTorrentStorage, getTorrents } from "@/api/torrents";
import type { Torrent, TorrentProgressEvent, TorrentStorage } from "@/types";

interface Args {
    initialTorrents: Torrent[];
    initialTotal: number;
    initialStorage: TorrentStorage | null;
    status: string;
    page: number;
    perPage: number;
}

type LiveMap = Record<number, TorrentProgressEvent>;

// WS「進度有變動才推」，卡住的任務不會再推 —— 掛載 / 刷新時的起始進度取自列表每筆的 `live`
// （後端列表就帶，不必逐筆打詳情）
function liveFromList(list: Torrent[]): LiveMap {
    const map: LiveMap = {};
    for (const t of list) {
        if (t.live) map[t.id] = { id: t.id, name: t.name ?? "", ...t.live };
    }
    return map;
}

// 任務列表狀態 + WS 即時進度：progress 推播進 liveMap、completed/failed 清 liveMap 並刷新列表。
// 篩選 / 換頁時 page.tsx 的 Suspense key 會讓這個 hook 重掛，所以初始值只取一次
export function useTorrentLive({ initialTorrents, initialTotal, initialStorage, status, page, perPage }: Args) {
    const [torrents, setTorrents] = useState<Torrent[]>(initialTorrents);
    const [total, setTotal] = useState(initialTotal);
    const [storage, setStorage] = useState<TorrentStorage | null>(initialStorage);
    const [liveMap, setLiveMap] = useState<LiveMap>(() => liveFromList(initialTorrents));

    const refresh = useCallback(async () => {
        try {
            const [{ data, total }, storageRes] = await Promise.all([
                getTorrents(status || null, page, perPage),
                getTorrentStorage().catch(() => null),
            ]);
            setTorrents(data);
            setTotal(total);
            if (storageRes) setStorage(storageRes);
            setLiveMap((prev) => ({ ...prev, ...liveFromList(data) }));
        } catch {
            // 列表刷新失敗就維持現狀，下次事件再試
        }
    }, [status, page, perPage]);

    // 斷線期間的完成／失敗通知不會補送，重連後重抓才不會一直停在「下載中」
    const { onReconnect } = useWsContext();
    useEffect(() => onReconnect(() => { void refresh(); }), [onReconnect, refresh]);

    useWsSubscribe("torrent_progress", (data) => {
        const ev = data as TorrentProgressEvent;
        setLiveMap((prev) => ({ ...prev, [ev.id]: ev }));
        // pending → downloading 沒有專屬事件，靠進度推播得知；真正的名稱也是這時才有（之前只有磁力連結）
        setTorrents((prev) =>
            prev.map((t) =>
                t.id === ev.id && t.status === "pending"
                    ? { ...t, status: "downloading", name: ev.name, error: null }
                    : t,
            ),
        );
    });

    useWsSubscribe("torrent_completed", (data) => {
        const ev = data as { id: number };
        setLiveMap((prev) => {
            const next = { ...prev };
            delete next[ev.id];
            return next;
        });
        refresh();
    });

    // 這輪沒找到 peers、排到隊尾等下一輪：狀態還是 pending，但 error 換了新訊息 → 刷列表
    useWsSubscribe("torrent_retrying", () => {
        refresh();
    });

    useWsSubscribe("torrent_failed", (data) => {
        const ev = data as { id: number };
        setLiveMap((prev) => {
            const next = { ...prev };
            delete next[ev.id];
            return next;
        });
        refresh();
    });

    return { torrents, total, storage, liveMap, refresh };
}
