import type { NextRequest } from "next/server";
import { searchTorrents } from "@/api/torrents";
import { adminJson, strParam } from "@/libs/admin-route";

// 搜尋 sukebei（使用者會連續查好幾次；走 Server Action 會跟「加入下載」互相排隊，見 libs/admin-route.ts）
// 參數合法性由後端驗（分類白名單、f 0–2、關鍵字長度），這裡只挑出三個 key
export async function GET(request: NextRequest) {
    const p = request.nextUrl.searchParams;
    const f = Number(p.get("f"));
    return adminJson(() => searchTorrents({
        q: p.get("q") ?? "",
        c: strParam(p, "c"),
        f: Number.isInteger(f) ? f : undefined,
    }));
}
