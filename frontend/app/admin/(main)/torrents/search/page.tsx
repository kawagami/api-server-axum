import { Suspense } from "react";
import type { Metadata } from "@/types";
import { requirePermission, getMyPermissions } from "@/libs/admin-permissions";
import { ListTableSkeleton } from "@/components/loading/table-skeleton";
import TorrentSearch from "./torrent-search";

export const metadata: Metadata = {
    title: "Torrent 搜尋",
    description: "搜尋 sukebei 並加入下載",
};

const SKELETON_HEADERS = ["名稱", "分類", "大小", "做種", "發布時間", "操作"];

export default async function TorrentSearchPage() {
    await requirePermission("torrent:read");
    const canCreate = (await getMyPermissions()).includes("torrent:create");
    // TorrentSearch 讀 useSearchParams（?q=&c=&f=）當初始條件，需要 Suspense 邊界
    return (
        <Suspense fallback={<ListTableSkeleton headers={SKELETON_HEADERS} rows={10} />}>
            <TorrentSearch canCreate={canCreate} />
        </Suspense>
    );
}
