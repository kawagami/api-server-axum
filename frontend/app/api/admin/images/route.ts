import type { NextRequest } from "next/server";
import { getImages } from "@/api/images";
import { adminJson, intParam } from "@/libs/admin-route";
import type { ImageStatus } from "@/types";

const STATUSES: readonly ImageStatus[] = ["active", "unused"];

// 圖片頁切換篩選 / 載入更多（為什麼不直接呼叫 Server Action 見 libs/admin-route.ts）
export async function GET(request: NextRequest) {
    const p = request.nextUrl.searchParams;
    return adminJson(() => getImages({
        status: STATUSES.find(s => s === p.get("status")),
        page: intParam(p, "page"),
        per_page: intParam(p, "per_page"),
    }));
}
