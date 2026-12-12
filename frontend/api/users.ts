import "server-only";

import { adminApi, path } from "@/libs/backend";
import type { User, Role } from "@/types";

export async function getUsers(): Promise<User[]> {
    return adminApi.get("/admin/users");
}

export async function getUserRoles(userId: number): Promise<Role[]> {
    return adminApi.get(path`/admin/users/${userId}/roles`);
}
