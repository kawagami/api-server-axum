import "server-only";

import { adminApi } from "@/libs/backend";
import type { Permission, RoleWithPermissions } from "@/types";

export async function getRoles(): Promise<RoleWithPermissions[]> {
    return adminApi.get("/admin/roles");
}

export async function getPermissions(): Promise<Permission[]> {
    return adminApi.get("/admin/permissions");
}
