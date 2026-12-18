import "server-only";

import { adminApi } from "@/libs/backend";
import type { UserListItem } from "@/types";

/** 有 `role:read` 時每筆附 `roles`（後端一次撈齊，不要逐人再查） */
export async function getUsers(): Promise<UserListItem[]> {
    return adminApi.get("/admin/users");
}
