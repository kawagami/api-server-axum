import { getImageSummary, getImages } from "@/api/images";
import { getPublicSettings } from "@/api/settings";
import { Suspense } from "react";
import ImageManager from "@/components/images/image-manager";
import { parseImageFilter } from "@/libs/image-filter";
import { getMyPermissions, requirePermission } from "@/libs/admin-permissions";
import { resolveImageCompressConfig } from "@/libs/image-config";
import type { Metadata } from "@/types";

export const metadata: Metadata = {
    title: "圖片",
    description: "上傳與管理文章用圖片",
};

export default async function Images({ searchParams }: { searchParams: Promise<{ status?: string | string[] }> }) {
    await requirePermission("image:read");
    const filter = parseImageFilter((await searchParams).status);
    const [firstPage, summary, publicSettings, permissions] = await Promise.all([
        getImages({ status: filter === "all" ? undefined : filter }),
        getImageSummary(),
        getPublicSettings(),
        getMyPermissions(),
    ]);

    return (
        <div className="w-full">
            {/* ImageManager 用 useFilterUrl 把分類寫回 URL（內含 useSearchParams） */}
            <Suspense>
                <ImageManager
                    initialPage={firstPage}
                    initialFilter={filter}
                    initialSummary={summary}
                    compressConfig={resolveImageCompressConfig(publicSettings)}
                    canCreate={permissions.includes("image:create")}
                    canDelete={permissions.includes("image:delete")}
                />
            </Suspense>
        </div>
    );
}
