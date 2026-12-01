"use client";

import { useState, useCallback, useSyncExternalStore } from 'react';
import useCountdownCore from './useCountdownCore';

const noopSubscribe = () => () => {};
/** 現在是一天中的第幾分鐘（原始值才不會每次 render 都是新物件、讓 useSyncExternalStore 無限重抓） */
const nowMinuteOfDay = () => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
};

export default function useAlarm() {
    // 預設帶「現在」的時刻，但**不能**在 useState 初始值裡 new Date()：server 跑在 UTC、瀏覽器是當地時間，
    // 兩邊算出的時刻不同就 hydration 失敗（React #418，2026-11-30 在 /tools/timers 實測到）。
    // server snapshot 回 null → 第一次 hydration 兩邊一致（顯示空白），之後才換成瀏覽器的當地時間
    const now = useSyncExternalStore(noopSubscribe, nowMinuteOfDay, () => null);
    const [picked, setPicked] = useState<{ hour?: number; minute?: number }>({});
    const hour = picked.hour ?? (now === null ? null : Math.floor(now / 60));
    const minute = picked.minute ?? (now === null ? null : now % 60);
    const setHour = useCallback((h: number) => setPicked((p) => ({ ...p, hour: h })), []);
    const setMinute = useCallback((m: number) => setPicked((p) => ({ ...p, minute: m })), []);
    const { targetTime, timeLeft, isRunning, isBeeping, startAt, clear, stopBeeping } = useCountdownCore();

    const startAlarm = useCallback(() => {
        if (hour === null || minute === null) return;
        const target = new Date();
        target.setHours(hour, minute, 0, 0);
        // 設定時刻已過 → 定到明天同一時刻
        if (target.getTime() <= Date.now()) {
            target.setDate(target.getDate() + 1);
        }
        startAt(target.getTime());
    }, [hour, minute, startAt]);

    const resetAlarm = useCallback(() => clear(0), [clear]);

    return {
        hour,
        setHour,
        minute,
        setMinute,
        timeLeft,
        targetTime,
        isRunning,
        isBeeping,
        startAlarm,
        resetAlarm,
        stopBeeping,
    };
}
