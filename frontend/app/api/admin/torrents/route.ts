import type { NextRequest } from "next/server";
import { getTorrents } from "@/api/torrents";
import { adminJson, intParam } from "@/libs/admin-route";
import type { TorrentStatus } from "@/types";

const STATUSES: readonly TorrentStatus[] = ["pending", "downloading", "completed", "failed"];

// 後台 WS 事件觸發的列表刷新（為什麼不直接呼叫 Server Action 見 libs/admin-route.ts）
export async function GET(request: NextRequest) {
    const p = request.nextUrl.searchParams;
    return adminJson(() => getTorrents(
        STATUSES.find(s => s === p.get("status")) ?? null,
        intParam(p, "page"),
        intParam(p, "per_page"),
    ));
}
