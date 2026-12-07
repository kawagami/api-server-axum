import { getTorrent } from "@/api/torrents";
import { adminJson } from "@/libs/admin-route";

// 下載中任務的即時進度（seedLive 一次查多筆；走 Server Action 會逐筆排隊，見 libs/admin-route.ts）
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ errorData: null }, { status: 400 });
    return adminJson(() => getTorrent(id));
}
