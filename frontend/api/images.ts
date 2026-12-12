import "server-only";

import { adminApi, path } from "@/libs/backend";
import type { Image, ImageStatus, ImageSummary, PaginatedResponse } from "@/types";

export interface GetImagesParams {
    /** 不給 = 全部 */
    status?: ImageStatus;
    page?: number;
    /** 不給 = 後端預設 60 */
    per_page?: number;
}

export async function getImages({ status, page = 1, per_page }: GetImagesParams = {}): Promise<PaginatedResponse<Image>> {
    return adminApi.get("/admin/images", { query: { status, page, per_page } });
}

export async function getImageSummary(): Promise<ImageSummary> {
    return adminApi.get("/admin/images/summary");
}

export async function uploadImage(formData: FormData): Promise<Image> {
    return adminApi.post("/admin/images", { body: formData });
}

export async function deleteImage(id: number): Promise<void> {
    await adminApi.send("DELETE", path`/admin/images/${id}`);
}
