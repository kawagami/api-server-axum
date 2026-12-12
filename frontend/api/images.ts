import "server-only";

import { adminApi, path } from "@/libs/backend";
import type { Image } from "@/types";

export async function getImages(): Promise<Image[]> {
    return adminApi.get("/admin/images");
}

export async function uploadImage(formData: FormData): Promise<Image> {
    return adminApi.post("/admin/images", { body: formData });
}

export async function deleteImage(id: number): Promise<void> {
    await adminApi.send("DELETE", path`/admin/images/${id}`);
}
