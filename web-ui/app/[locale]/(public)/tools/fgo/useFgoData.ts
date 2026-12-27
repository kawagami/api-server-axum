import { useCallback, useEffect, useMemo, useState } from "react";
import { fetchEquip, fetchMysticCodes, fetchServant, fetchSkill, fetchTables } from "./_atlas/client";
import { buildTriggerSkill, collectTriggerIds, functionListsOf } from "./_atlas/normalize";
import type { RawEquip, RawMysticCode, RawServant, RawSkill } from "./_atlas/types";
import type { GameTables } from "./_engine/types";

/**
 * 依 ID 逐筆抓。一筆失敗只記下那一筆（畫面在那一格顯示），其他照用；
 * 存檔或分享連結裡有不存在的 ID 時，整頁才不會永遠打不開
 */
function useById<T>(ids: readonly number[], load: (id: number) => Promise<T>, attempt: number) {
    const [items, setItems] = useState<Record<number, T>>({});
    const [failed, setFailed] = useState<ReadonlySet<number>>(new Set());
    const key = ids.join(",");
    useEffect(() => {
        if (!key) return;
        let alive = true;
        const wanted = [...new Set(key.split(",").map(Number))];
        Promise.allSettled(wanted.map(load)).then((results) => {
            if (!alive) return;
            const ok: Record<number, T> = {};
            const bad = new Set<number>();
            results.forEach((r, i) => (r.status === "fulfilled" ? (ok[wanted[i]] = r.value) : bad.add(wanted[i])));
            setItems((prev) => ({ ...prev, ...ok }));
            setFailed(bad);
        });
        return () => {
            alive = false;
        };
    }, [key, load, attempt]);
    return { items, failed };
}

/**
 * 規劃器需要的 Atlas 資料：開頁就抓相性表與魔術禮裝（小），從者 / 禮裝依隊伍內容按需抓。
 * 抓取本身在 `_atlas/client.ts` 有記憶體快取，這裡只管 React 狀態。
 */
export function useFgoData(svtIds: readonly number[], ceIds: readonly number[]) {
    const [tables, setTables] = useState<GameTables | null>(null);
    const [mysticCodes, setMysticCodes] = useState<RawMysticCode[] | null>(null);
    const [failed, setFailed] = useState(false);
    // 遞增即重抓（失敗的請求不會留在 client 快取）
    const [attempt, setAttempt] = useState(0);
    const { items: servants, failed: failedServants } = useById<RawServant>(svtIds, fetchServant, attempt);
    const { items: equips, failed: failedEquips } = useById<RawEquip>(ceIds, fetchEquip, attempt);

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

    // 觸發型 buff 叫起的技能：從已載入的從者／禮裝／魔術禮裝（以及已抓到的觸發技能本身，處理巢狀）找 id，
    // 缺的補抓。抓失敗的記下來不重抓（引擎會對缺資料的觸發發警告），重試鈕會清掉重來
    const [triggerRaws, setTriggerRaws] = useState<Record<number, RawSkill>>({});
    const [triggerFailed, setTriggerFailed] = useState<ReadonlySet<number>>(new Set());
    const wantedTriggers = useMemo(() => {
        const sources = [...Object.values(servants), ...Object.values(equips), ...(mysticCodes ?? []), ...Object.values(triggerRaws)];
        const ids = collectTriggerIds(sources.flatMap(functionListsOf));
        return [...ids].filter((id) => !(id in triggerRaws) && !triggerFailed.has(id)).sort((a, b) => a - b);
    }, [servants, equips, mysticCodes, triggerRaws, triggerFailed]);
    const wantedKey = wantedTriggers.join(",");

    useEffect(() => {
        if (!wantedKey) return;
        let alive = true;
        const ids = wantedKey.split(",").map(Number);
        Promise.allSettled(ids.map((id) => fetchSkill(id))).then((results) => {
            if (!alive) return;
            const ok: Record<number, RawSkill> = {};
            const bad: number[] = [];
            results.forEach((r, i) => (r.status === "fulfilled" ? (ok[ids[i]] = r.value) : bad.push(ids[i])));
            if (Object.keys(ok).length > 0) setTriggerRaws((prev) => ({ ...prev, ...ok }));
            if (bad.length > 0) setTriggerFailed((prev) => new Set([...prev, ...bad]));
        });
        return () => {
            alive = false;
        };
    }, [wantedKey]);

    const triggers = useMemo(() => new Map(Object.values(triggerRaws).map((raw) => [raw.id, buildTriggerSkill(raw)] as const)), [triggerRaws]);

    const retry = useCallback(() => {
        setTriggerFailed(new Set());
        setFailed(false);
        setAttempt((n) => n + 1);
    }, []);

    return { tables, mysticCodes, servants, equips, failedServants, failedEquips, triggers, failed, retry };
}
