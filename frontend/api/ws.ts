import "server-only";

import { adminApi } from "@/libs/backend";
import type { WsConnection } from "@/types";

export async function getWsConnections(): Promise<WsConnection[]> {
    return adminApi.get("/admin/ws/connections");
}
