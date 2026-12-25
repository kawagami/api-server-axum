import type { ImageStatus } from "@/types";

/** 圖片頁的分類 tab（`?status=`） */
export type ImageFilter = "all" | ImageStatus;

export function parseImageFilter(raw: string | string[] | undefined): ImageFilter {
    return raw === "active" || raw === "unused" ? raw : "all";
}
