import "server-only";

import { adminApi } from "@/libs/backend";
import type { Role, Permission } from "@/types";

export async function getRoles(): Promise<Role[]> {
    return adminApi.get("/admin/roles");
}

export async function getPermissions(): Promise<Permission[]> {
    return adminApi.get("/admin/permissions");
}
