"use client";

import { usePathname } from "@/i18n/navigation";

/**
 * 換頁淡入，掛在 (public) layout 讓全前台一致（只掛在某個區塊的話，同一個站會有兩種換頁觀感）。
 * key={pathname} 讓每次換路徑重新掛載，動畫才會重播。
 */
export default function PageTransition({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();

    return (
        <div key={pathname} className="w-full animate-fade-in">
            {children}
        </div>
    );
}
