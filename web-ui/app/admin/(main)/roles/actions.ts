import { revalidate } from '@/runtime/router';
import { adminApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { Role } from "@/types";

// 回結果而不 throw（理由同 users/actions.ts）：
// 內建角色不可改、角色重名、授出超過自己的權限等失敗，要把後端的訊息顯示給使用者。

export async function createRole(formData: FormData): Promise<ActionResult<Role>> {
    return runAction(async () => {
        const role = await adminApi.post<Role>('/admin/roles', {
            json: {
                name: formData.get('name'),
                description: formData.get('description') || undefined,
            },
        });
        revalidate(false);
        return role;
    });
}

export async function deleteRole(id: number): Promise<ActionResult> {
    return runAction(async () => {
        await adminApi.send('DELETE', path`/admin/roles/${id}`);
        revalidate(false);
    });
}

export async function setRolePermissions(roleId: number, permissionIds: number[]): Promise<ActionResult> {
    return runAction(async () => {
        await adminApi.send('PUT', path`/admin/roles/${roleId}/permissions`, { json: { permission_ids: permissionIds } });
        revalidate(false);
    });
}

export async function setUserRoles(userId: number, roleIds: number[]): Promise<ActionResult> {
    return runAction(async () => {
        await adminApi.send('PUT', path`/admin/users/${userId}/roles`, { json: { role_ids: roleIds } });
        revalidate(false);
    });
}
