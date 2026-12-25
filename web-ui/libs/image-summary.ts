import type { ImageSummary } from "@/types";
import type { ManagedImage } from "@/hooks/useImageManager";

/**
 * 上傳（+1）/ 刪除（-1）一張圖後就地調整頂端統計，免得每次動作都重打 `/admin/images/summary`。
 * 規則與後端 `repositories::images::summary` 一致：`size_bytes` 為 null 只算張數不算容量。
 */
export function applyImageToSummary(
    summary: ImageSummary,
    image: Pick<ManagedImage, "status" | "size_bytes">,
    sign: 1 | -1,
): ImageSummary {
    const bytes = (image.size_bytes ?? 0) * sign;
    const unused = image.status === "unused";
    return {
        total: summary.total + sign,
        total_bytes: summary.total_bytes + bytes,
        active: summary.active + (image.status === "active" ? sign : 0),
        unused: summary.unused + (unused ? sign : 0),
        unused_bytes: summary.unused_bytes + (unused ? bytes : 0),
    };
}
