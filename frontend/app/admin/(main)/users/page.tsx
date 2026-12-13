import { getUsers, getUserRoles } from "@/api/users";
import { getRoles } from "@/api/roles";
import { findSetting, getSettings } from "@/api/settings";
import { requirePermission, getCurrentAdmin } from "@/libs/admin-permissions";
import UserRolesPanel from "./user-roles-panel";
import CreateUserForm from "./create-user-form";
import DeleteUserButton from "./delete-user-button";
import type { Metadata } from "next";
import AdminTableContainer from "@/components/admin/admin-table-container";
import PageHeader from "@/components/admin/page-header";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";

export const metadata: Metadata = {
    title: "管理員",
    description: "後台管理員帳號與角色",
};

export default async function Users() {
    await requirePermission("user:read");
    const me = await getCurrentAdmin();
    // 這頁只保證有 user:read；其餘資料與操作各有自己的權限，缺了就不抓、不給按鈕，
    // 不然一支 403 會讓整頁變錯誤頁，或留下按了才被擋的按鈕
    const can = (permission: string) => me.permissions.includes(permission);
    const canReadRoles = can("role:read");
    const canAssignRoles = canReadRoles && can("role:assign");
    const canCreate = can("user:create");
    const canDelete = can("user:delete");
    // `new_user_default_roles` 是平台保留 key：沒有 platform:read 時後端根本不回它
    const canReadDefaults = canAssignRoles && canCreate && can("setting:read") && can("platform:read");

    const [users, allRoles, settings] = await Promise.all([
        getUsers(),
        canReadRoles ? getRoles() : Promise.resolve([]),
        canReadDefaults ? getSettings() : Promise.resolve(null),
    ]);

    const usersWithRoles = await Promise.all(
        users.map(async user => ({
            ...user,
            roles: canReadRoles ? await getUserRoles(user.id) : [],
        }))
    );

    // 新增管理員時預設勾選的角色（逗號分隔角色名稱）；讀不到就不預勾，送空陣列時後端同樣會套用這組預設
    const defaultRoleNames = String((settings && findSetting(settings, "new_user_default_roles")) ?? "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
    const defaultRoleIds = allRoles.filter(r => defaultRoleNames.includes(r.name)).map(r => r.id);
    const colSpan = 3 + (canReadRoles ? 1 : 0) + (canDelete ? 1 : 0);

    return (
        <div className="w-full flex flex-col gap-4">
            <PageHeader title="管理員" description={`共 ${usersWithRoles.length} 位管理員`} />
            {canCreate && (
                <CreateUserForm allRoles={canAssignRoles ? allRoles : []} defaultRoleIds={defaultRoleIds} />
            )}
            {/* 手機版藏 ID 與 Email（選填欄位），把寬度留給名稱、角色與刪除鈕；不藏的話 Email 被擠成一字母一行、刪除鈕要橫捲才看得到 */}
            <AdminTableContainer>
                <AdminTable>
                    <thead>
                        <AdminHeadRow>
                            <AdminTh className="hidden sm:table-cell">ID</AdminTh>
                            <AdminTh>名稱</AdminTh>
                            <AdminTh className="hidden sm:table-cell">Email</AdminTh>
                            {canReadRoles && <AdminTh>角色</AdminTh>}
                            {canDelete && <AdminTh>操作</AdminTh>}
                        </AdminHeadRow>
                    </thead>
                    <tbody>
                        {usersWithRoles.length === 0 ? (
                            <AdminEmptyRow colSpan={colSpan}>目前沒有管理員</AdminEmptyRow>
                        ) : (
                            usersWithRoles.map(user => (
                                <AdminRow key={user.id}>
                                    <AdminTd className="text-xs hidden sm:table-cell">{user.id}</AdminTd>
                                    <AdminTd>{user.name}</AdminTd>
                                    <AdminTd className="hidden sm:table-cell break-all">{user.email || "—"}</AdminTd>
                                    {canReadRoles && (
                                        <AdminTd>
                                            <UserRolesPanel
                                                userId={user.id}
                                                userName={user.name}
                                                initialRoles={user.roles}
                                                allRoles={allRoles}
                                                editable={canAssignRoles}
                                            />
                                        </AdminTd>
                                    )}
                                    {canDelete && (
                                        <AdminTd>
                                            <DeleteUserButton
                                                user={{ id: user.id, name: user.name }}
                                                isSelf={user.id === me.id}
                                            />
                                        </AdminTd>
                                    )}
                                </AdminRow>
                            ))
                        )}
                    </tbody>
                </AdminTable>
            </AdminTableContainer>
        </div>
    );
}
