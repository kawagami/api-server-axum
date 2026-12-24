"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * 橫跨整列的 `<td>`（空狀態列、展開的細節列）。`colSpan` 傳全部欄數，掛上後改成**目前看得到的**表頭欄數。
 *
 * 不能直接用全部欄數：窄螢幕用 `hidden md:table-cell` 收掉的欄仍算在 colSpan 裡，瀏覽器會補出看不見的空欄，
 * `table-fixed` 下還會分走寬度 —— 系統日誌點開一列，訊息欄就只剩一半寬。
 * 直接改 DOM 不走 state：要在畫出來之前改好，欄寬才不會閃一下。
 */
export default function FullSpanCell({ colSpan, ...props }: React.ComponentProps<"td"> & { colSpan: number }) {
    const ref = useRef<HTMLTableCellElement>(null);

    useLayoutEffect(() => {
        const cell = ref.current;
        const table = cell?.closest("table");
        const headRow = table?.tHead?.rows[0];
        if (!cell || !table || !headRow) return;
        const update = () => {
            const visible = Array.from(headRow.cells).filter(th => getComputedStyle(th).display !== "none").length;
            cell.colSpan = Math.max(1, visible);
        };
        update();
        const observer = new ResizeObserver(update);
        observer.observe(table);
        return () => observer.disconnect();
    }, [colSpan]);

    return <td ref={ref} colSpan={colSpan} {...props} />;
}
