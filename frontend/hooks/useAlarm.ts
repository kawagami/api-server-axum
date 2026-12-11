"use client";

import { useState, useCallback, useSyncExternalStore } from 'react';
import useCountdownCore from './useCountdownCore';

/** 每 15 秒重讀一次「現在幾分」：預設時刻與「明天」標示要跟著時間走（頁面常常一開好幾個小時） */
const minuteSubscribe = (onChange: () => void) => {
    const id = setInterval(onChange, 15_000);
    return () => clearInterval(id);
};
/** 現在是一天中的第幾分鐘（原始值才不會每次 render 都是新物件、讓 useSyncExternalStore 無限重抓） */
const nowMinuteOfDay = () => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
};
const MINUTES_PER_DAY = 24 * 60;
/** 預設鬧鐘時刻 = 現在＋1 小時。以前預設「現在」，直接按設定就變成明天同一時刻（2026-12-11 巡檢） */
const DEFAULT_OFFSET_MIN = 60;

export default function useAlarm() {
    // 預設帶「現在」的時刻，但**不能**在 useState 初始值裡 new Date()：server 跑在 UTC、瀏覽器是當地時間，
    // 兩邊算出的時刻不同就 hydration 失敗（React #418，2026-11-30 在 /tools/timers 實測到）。
    // server snapshot 回 null → 第一次 hydration 兩邊一致（顯示空白），之後才換成瀏覽器的當地時間
    const now = useSyncExternalStore(minuteSubscribe, nowMinuteOfDay, () => null);
    const [picked, setPicked] = useState<{ hour?: number; minute?: number }>({});
    const fallback = now === null ? null : (now + DEFAULT_OFFSET_MIN) % MINUTES_PER_DAY;
    const hour = picked.hour ?? (fallback === null ? null : Math.floor(fallback / 60));
    const minute = picked.minute ?? (fallback === null ? null : fallback % 60);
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

    // 會不會響在明天：跑起來看實際目標的日期；還沒跑就用同一條規則（時刻 ≤ 現在 → 明天）預告。
    // 目標日期用 targetTime 的「當地日期」跟現在比，不能用 timeLeft > 某值之類的近似
    const isTomorrow = targetTime !== null
        ? new Date(targetTime).toDateString() !== new Date(targetTime - timeLeft * 1000).toDateString()
        : hour !== null && minute !== null && now !== null && hour * 60 + minute <= now;

    return {
        hour,
        setHour,
        minute,
        setMinute,
        timeLeft,
        targetTime,
        isRunning,
        isBeeping,
        isTomorrow,
        startAlarm,
        resetAlarm,
        stopBeeping,
    };
}
