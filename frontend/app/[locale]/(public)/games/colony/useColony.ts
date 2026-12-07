"use client";

// 殖民地的外部 store：讀寫存檔、每秒依現實時間推進、多分頁同步，React 端用 useSyncExternalStore 讀快照。
// 模擬只在瀏覽器跑；SSR 與 hydration 時快照固定是 loading，不會 mismatch。

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocale } from 'next-intl';
import { advance, catchUp, summarize, type AwaySummary } from './engine/advance';
import {
    buyRelic, cancelJob, enqueueBuilding, recruit, setExpeditionRepeat, setPriority, setRaidChoice, setResearch, setTarget, startExpedition,
    toggleResearchQueue, trade, type TradeSide,
} from './engine/actions';
import { AWAY_SUMMARY_MS, type BuildingId, type ExpeditionId, type Priority, type RaidChoice, type ResearchId, type ResourceId, type TradeGood, type WorkId } from './engine/defs';
import { SAVE_VERSION, type SaveFile } from './engine/save';
import { newSettlement, type PerkBuys } from './engine/legacy';
import { newColony, type ColonyState, type Legacy } from './engine/state';
import { discardBrokenSave, isSaveKey, readSave, writeSave } from './colony-storage';
import { namePool } from './names';

export interface ColonySnapshot {
    status: 'loading' | 'ready' | 'broken';
    save: SaveFile | null;
    /** localStorage 寫不進去（私密模式、容量滿） */
    saveError: boolean;
    summary: AwaySummary | null;
}

const LOADING: ColonySnapshot = { status: 'loading', save: null, saveError: false, summary: null };
const getServerSnapshot = () => LOADING;

/** 新殖民地先跑 1 tick，開局畫面上大家就已經在做事（不會先顯示 5 秒「閒晃」） */
const freshColony = (names: readonly string[], legacy?: Legacy) => advance(newColony(randomSeed(), names, legacy), 1);

function randomSeed(): number {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] | 0;
}

class ColonyStore {
    private snap: ColonySnapshot = LOADING;
    private listeners = new Set<() => void>();
    private timer: ReturnType<typeof setInterval> | null = null;
    private names: readonly string[] = [];
    /** 分頁切到背景時的狀態，回來時拿來做「你不在的時候」 */
    private hidden: { state: ColonyState; at: number } | null = null;

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
    };

    getSnapshot = () => this.snap;

    private set(patch: Partial<ColonySnapshot>) {
        this.snap = { ...this.snap, ...patch };
        for (const l of this.listeners) l();
    }

    start(names: readonly string[]) {
        this.names = names;
        if (this.timer !== null) return;
        this.load();
        this.timer = setInterval(this.tick, 1000);
        document.addEventListener('visibilitychange', this.onVisibility);
        window.addEventListener('storage', this.onStorage);
        window.addEventListener('pagehide', this.tick);
    }

    stop() {
        if (this.timer === null) return;
        clearInterval(this.timer);
        this.timer = null;
        document.removeEventListener('visibilitychange', this.onVisibility);
        window.removeEventListener('storage', this.onStorage);
        window.removeEventListener('pagehide', this.tick);
    }

    private load() {
        const result = readSave();
        if (result.kind === 'broken') {
            this.set({ status: 'broken' });
            return;
        }
        const now = Date.now();
        const base: SaveFile = result.kind === 'ok'
            ? result.save
            : { version: SAVE_VERSION, rev: 0, lastTs: now, state: freshColony(this.names) };
        const r = catchUp(base.state, base.lastTs, now);
        const elapsed = now - base.lastTs;
        const summary = result.kind === 'ok' && elapsed >= AWAY_SUMMARY_MS ? summarize(base.state, r.state, elapsed) : null;
        const save: SaveFile = { ...base, state: r.state, lastTs: r.lastTs, rev: base.rev + 1 };
        // StrictMode 會 start → stop → start，第二次讀到的是剛補算完的存檔，不要把第一次的摘要蓋掉
        this.set({ status: 'ready', save, summary: summary ?? this.snap.summary, saveError: !writeSave(save) });
    }

    /** 其他分頁寫過更新的存檔就採用它（不覆蓋） */
    private syncFromStorage() {
        const current = this.snap.save;
        if (!current) return;
        const result = readSave();
        if (result.kind === 'ok' && result.save.rev > current.rev) this.set({ save: result.save });
    }

    private update(fn: (save: SaveFile) => SaveFile) {
        if (this.snap.status !== 'ready') return;
        this.syncFromStorage();
        const current = this.snap.save;
        if (!current) return;
        const next = fn(current);
        if (next === current) return;
        const save = { ...next, rev: current.rev + 1 };
        this.set({ save, saveError: !writeSave(save) });
    }

    private tick = () => {
        this.update(save => {
            const r = catchUp(save.state, save.lastTs, Date.now());
            if (r.state === save.state && r.lastTs === save.lastTs) return save;
            return { ...save, state: r.state, lastTs: r.lastTs };
        });
    };

    private onVisibility = () => {
        const save = this.snap.save;
        if (document.visibilityState === 'hidden') {
            if (save) this.hidden = { state: save.state, at: Date.now() };
            return;
        }
        this.tick();
        const hidden = this.hidden;
        this.hidden = null;
        const after = this.snap.save?.state;
        if (!hidden || !after) return;
        const realMs = Date.now() - hidden.at;
        if (realMs >= AWAY_SUMMARY_MS) this.set({ summary: summarize(hidden.state, after, realMs) });
    };

    private onStorage = (e: StorageEvent) => {
        if (isSaveKey(e.key)) this.syncFromStorage();
    };

    private applyState(fn: (state: ColonyState) => ColonyState) {
        this.update(save => {
            const state = fn(save.state);
            return state === save.state ? save : { ...save, state };
        });
    }

    /** 整局換掉（重新開始、新的荒地）：不補算、不出摘要 */
    private replace(state: ColonyState) {
        const stored = readSave();
        // rev 要比所有分頁都大，否則下一秒又被別的分頁的舊殖民地蓋回去
        const rev = Math.max(this.snap.save?.rev ?? 0, stored.kind === 'ok' ? stored.save.rev : 0) + 1;
        const save: SaveFile = { version: SAVE_VERSION, rev, lastTs: Date.now(), state };
        this.hidden = null;
        this.set({ status: 'ready', save, summary: null, saveError: !writeSave(save) });
    }

    actions = {
        setPriority: (colonistId: number, work: WorkId, priority: Priority) =>
            this.applyState(s => setPriority(s, colonistId, work, priority)),
        setTarget: (res: ResourceId, value: number) => this.applyState(s => setTarget(s, res, value)),
        enqueue: (building: BuildingId) => this.applyState(s => enqueueBuilding(s, building)),
        cancel: (jobId: number) => this.applyState(s => cancelJob(s, jobId)),
        setResearch: (id: ResearchId | null) => this.applyState(s => setResearch(s, id)),
        toggleResearchQueue: (id: ResearchId) => this.applyState(s => toggleResearchQueue(s, id)),
        startExpedition: (id: ExpeditionId, memberIds: number[], repeat: boolean, guide: boolean) =>
            this.applyState(s => startExpedition(s, id, memberIds, repeat, guide)),
        setExpeditionRepeat: (repeat: boolean) => this.applyState(s => setExpeditionRepeat(s, repeat)),
        buyRelic: () => this.applyState(buyRelic),
        trade: (good: TradeGood, side: TradeSide) => this.applyState(s => trade(s, good, side)),
        recruit: () => this.applyState(recruit),
        setRaidChoice: (choice: RaidChoice) => this.applyState(s => setRaidChoice(s, choice)),
        dismissSummary: () => this.set({ summary: null }),
        /** 重新開始（讀不了的存檔先備份）；傳承（買過的加成、剩下的點數）保留 */
        reset: () => {
            if (this.snap.status === 'broken') discardBrokenSave();
            this.replace(freshColony(this.names, this.snap.save?.state.legacy));
        },
        /** 鐘樓蓋好後到新的荒地：買加成、開新局 */
        newSettlement: (buys: PerkBuys) => {
            this.syncFromStorage();
            const current = this.snap.save?.state;
            const next = current && newSettlement(current, randomSeed(), this.names, buys);
            if (next) this.replace(advance(next, 1));
        },
    };
}

export type ColonyActions = ColonyStore['actions'];

export function useColony() {
    const locale = useLocale();
    const [store] = useState(() => new ColonyStore());
    const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, getServerSnapshot);

    useEffect(() => {
        store.start(namePool(locale));
        return () => store.stop();
    }, [store, locale]);

    return { ...snap, actions: store.actions };
}
