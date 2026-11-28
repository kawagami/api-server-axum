"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchEquip, fetchMysticCodes, fetchServant, fetchTables } from "./_atlas/client";
import type { RawEquip, RawMysticCode, RawServant } from "./_atlas/types";
import type { GameTables } from "./_engine/types";

/**
 * 規劃器需要的 Atlas 資料：開頁就抓相性表與魔術禮裝（小），從者 / 禮裝依隊伍內容按需抓。
 * 抓取本身在 `_atlas/client.ts` 有記憶體快取，這裡只管 React 狀態。
 */
export function useFgoData(svtIds: readonly number[], ceIds: readonly number[]) {
    const [tables, setTables] = useState<GameTables | null>(null);
    const [mysticCodes, setMysticCodes] = useState<RawMysticCode[] | null>(null);
    const [servants, setServants] = useState<Record<number, RawServant>>({});
    const [equips, setEquips] = useState<Record<number, RawEquip>>({});
    const [failed, setFailed] = useState(false);
    // 遞增即重抓（失敗的請求不會留在 client 快取）
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let alive = true;
        Promise.all([fetchTables(), fetchMysticCodes()])
            .then(([t, m]) => {
                if (!alive) return;
                setTables(t);
                setMysticCodes(m);
            })
            .catch(() => alive && setFailed(true));
        return () => {
            alive = false;
        };
    }, [attempt]);

    const svtKey = svtIds.join(",");
    useEffect(() => {
        let alive = true;
        const ids = svtKey ? svtKey.split(",").map(Number) : [];
        Promise.all(ids.map((id) => fetchServant(id).then((s) => [id, s] as const)))
            .then((list) => {
                if (!alive || list.length === 0) return;
                setServants((prev) => {
                    const next = { ...prev };
                    for (const [id, s] of list) next[id] = s;
                    return next;
                });
            })
            .catch(() => alive && setFailed(true));
        return () => {
            alive = false;
        };
    }, [svtKey, attempt]);

    const ceKey = ceIds.join(",");
    useEffect(() => {
        let alive = true;
        const ids = ceKey ? ceKey.split(",").map(Number) : [];
        Promise.all(ids.map((id) => fetchEquip(id).then((e) => [id, e] as const)))
            .then((list) => {
                if (!alive || list.length === 0) return;
                setEquips((prev) => {
                    const next = { ...prev };
                    for (const [id, e] of list) next[id] = e;
                    return next;
                });
            })
            .catch(() => alive && setFailed(true));
        return () => {
            alive = false;
        };
    }, [ceKey, attempt]);

    const retry = useCallback(() => {
        setFailed(false);
        setAttempt((n) => n + 1);
    }, []);

    return { tables, mysticCodes, servants, equips, failed, retry };
}
