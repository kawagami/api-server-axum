import { useEffect, useState } from "react";

/**
 * 前台破壞性動作「按兩次」（ARCHITECTURE「破壞性操作的確認」）：第一次只上膛，3 秒沒再按自動取消。
 * 用 key 區分是哪一顆（同一區可能有很多「移除」）。
 */
export function useArmed(): [string | null, (key: string, action: () => void) => void] {
    const [armed, setArmed] = useState<string | null>(null);

    useEffect(() => {
        if (!armed) return;
        const id = setTimeout(() => setArmed(null), 3000);
        return () => clearTimeout(id);
    }, [armed]);

    const press = (key: string, action: () => void) => {
        if (armed === key) {
            setArmed(null);
            action();
        } else {
            setArmed(key);
        }
    };

    return [armed, press];
}
