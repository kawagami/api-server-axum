import { useEffect } from "react";

/** `active` 為真時，重新整理／關分頁前由瀏覽器警告。站內換頁它管不到，要搭配 `useLeaveGuard` */
export function useBeforeUnload(active: boolean) {
    useEffect(() => {
        if (!active) return;
        const handler = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            e.returnValue = "";
        };
        window.addEventListener("beforeunload", handler);
        return () => window.removeEventListener("beforeunload", handler);
    }, [active]);
}
