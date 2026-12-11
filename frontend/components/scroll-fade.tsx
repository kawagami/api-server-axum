"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 橫向可捲動容器，右側還有內容時在右緣疊一層漸層，提示「往右還有」。
 *
 * 手機上寬表格（排班 31 天、統計表）被 overflow-x-auto 切掉一截時，
 * 光看畫面分不出是「表格就這麼寬」還是「可以滑」（2026-12-11 工具頁巡檢）。
 * 捲到底漸層就淡掉；不需要捲的寬度則完全不出現。
 *
 * `fadeFrom` 要等於所在卡片的底色，漸層才會融進去。
 */
export default function ScrollFade({
    children,
    fadeFrom = "from-white dark:from-neutral-800",
}: {
    children: React.ReactNode;
    fadeFrom?: string;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const [more, setMore] = useState(false);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const update = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
        // ResizeObserver 在 observe 當下就會回報一次，初值由它算，不在 effect 裡同步 setState
        const observer = new ResizeObserver(update);
        observer.observe(el);
        if (el.firstElementChild) observer.observe(el.firstElementChild);
        el.addEventListener("scroll", update, { passive: true });
        return () => {
            observer.disconnect();
            el.removeEventListener("scroll", update);
        };
    }, []);

    return (
        <div className="relative">
            <div ref={ref} className="overflow-x-auto">
                {children}
            </div>
            <div
                aria-hidden
                className={`pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l ${fadeFrom} to-transparent transition-opacity ${more ? "opacity-100" : "opacity-0"}`}
            />
        </div>
    );
}
