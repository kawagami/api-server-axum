import { useState } from "react";
import { usePathname } from "@/i18n/navigation";

/**
 * 換頁淡入，掛在 (public) layout 讓全前台一致（只掛在某個區塊的話，同一個站會有兩種換頁觀感）。
 * key={pathname} 讓每次換路徑重新掛載，動畫才會重播。
 * 剛打開的那一頁不播：內容在伺服器送來的 HTML 裡就看得到，React 接手時再淡入一次會整頁閃一下
 */
export default function PageTransition({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const [first] = useState(pathname);
    const [navigated, setNavigated] = useState(false);
    if (!navigated && pathname !== first) setNavigated(true);

    return (
        <div key={pathname} className={`w-full ${navigated ? "animate-fade-in" : ""}`}>
            {children}
        </div>
    );
}
