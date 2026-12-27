import { getRoles } from "@/api/roles";
import { getPermissions } from "@/api/roles";
import RolesManager from "./roles-manager";
import { getMyPermissions, requirePermission } from "@/libs/admin-permissions";
import type { Metadata } from "@/types";

export const metadata: Metadata = {
    title: "角色",
    description: "角色與權限設定",
};

export default async function RolesPage() {
    await requirePermission("role:read");
    const [roles, permissions, mine] = await Promise.all([getRoles(), getPermissions(), getMyPermissions()]);

    return (
        <div className="w-full">
            <RolesManager
                initialRoles={roles}
                allPermissions={permissions}
                canCreate={mine.includes("role:create")}
                canUpdate={mine.includes("role:update")}
                canDelete={mine.includes("role:delete")}
            />
        </div>
    );
}
