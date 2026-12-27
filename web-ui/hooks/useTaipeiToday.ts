import { useSyncExternalStore } from "react";
import { taipeiDate } from "@/libs/public-datetime";

const today = () => taipeiDate();
const subscribe = (changed: () => void) => {
    const timer = setInterval(changed, 30_000);
    // 手機鎖屏期間計時器會停，回到畫面馬上對一次
    document.addEventListener("visibilitychange", changed);
    return () => {
        clearInterval(timer);
        document.removeEventListener("visibilitychange", changed);
    };
};

/** 台北的今天 `YYYY-MM-DD`，頁面開著跨過午夜會跟著換 */
export const useTaipeiToday = () => useSyncExternalStore(subscribe, today, today);
