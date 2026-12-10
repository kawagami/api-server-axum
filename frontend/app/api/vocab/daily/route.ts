import type { NextRequest } from "next/server";
import { getVocabDaily } from "@/api/vocab";
import { adminJson } from "@/libs/admin-route";

// 每日挑戰榜(訪客可看,登入時多帶自己的名次)。client 打完一局要刷新,讀取走 Route Handler
// 不走 Server Action(會和答題等 action 排隊,見 libs/admin-route.ts;殼本身與後台無關,只是共用)
export async function GET(request: NextRequest) {
    const language = request.nextUrl.searchParams.get("language") === "ja" ? "ja" : "en";
    return adminJson(() => getVocabDaily(language));
}
