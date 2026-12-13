import type { ImageStatus } from "@/types";

/** 圖片頁的分類 tab（`?status=`）。不放在 image-manager.tsx：那是 "use client" 模組，server 的 page.tsx 呼叫不到裡面的函式 */
export type ImageFilter = "all" | ImageStatus;

export function parseImageFilter(raw: string | string[] | undefined): ImageFilter {
    return raw === "active" || raw === "unused" ? raw : "all";
}
