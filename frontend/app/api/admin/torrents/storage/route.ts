import { getTorrentStorage } from "@/api/torrents";
import { adminJson } from "@/libs/admin-route";

// 後台 WS 事件觸發的磁碟用量刷新（為什麼不直接呼叫 Server Action 見 libs/admin-route.ts）
export async function GET() {
    return adminJson(() => getTorrentStorage());
}
