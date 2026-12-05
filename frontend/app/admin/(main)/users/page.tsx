import { getUsers, getUserRoles } from "@/api/users";
import { getRoles } from "@/api/roles";
import { getSettings } from "@/app/admin/(main)/settings/actions";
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
    const [users, allRoles, settings, me] = await Promise.all([getUsers(), getRoles(), getSettings(), getCurrentAdmin()]);

    const usersWithRoles = await Promise.all(
        users.map(async user => ({
            ...user,
            roles: await getUserRoles(user.id),
        }))
    );

    // 新增管理員時預設勾選的角色 — 由 app_settings `new_user_default_roles`（逗號分隔角色名稱）決定
    const defaultRoleNames = (Object.values(settings).flat().find(s => s.key === "new_user_default_roles")?.value ?? "")
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
    const defaultRoleIds = allRoles.filter(r => defaultRoleNames.includes(r.name)).map(r => r.id);

    return (
        <div className="w-full flex flex-col gap-4">
            <PageHeader title="管理員" description={`共 ${usersWithRoles.length} 位管理員`} />
            <CreateUserForm allRoles={allRoles} defaultRoleIds={defaultRoleIds} />
            {/* 手機版藏 ID 與 Email（選填欄位），把寬度留給名稱、角色與刪除鈕；以前 Email 被擠成一字母一行、刪除鈕要橫捲才看得到 */}
            <AdminTableContainer>
                <AdminTable>
                    <thead>
                        <AdminHeadRow>
                            <AdminTh className="hidden sm:table-cell">ID</AdminTh>
                            <AdminTh>名稱</AdminTh>
                            <AdminTh className="hidden sm:table-cell">Email</AdminTh>
                            <AdminTh>角色</AdminTh>
                            <AdminTh>操作</AdminTh>
                        </AdminHeadRow>
                    </thead>
                    <tbody>
                        {usersWithRoles.length === 0 ? (
                            <AdminEmptyRow colSpan={5}>目前沒有管理員</AdminEmptyRow>
                        ) : (
                            usersWithRoles.map(user => (
                                <AdminRow key={user.id}>
                                    <AdminTd className="text-xs hidden sm:table-cell">{user.id}</AdminTd>
                                    <AdminTd>{user.name}</AdminTd>
                                    <AdminTd className="hidden sm:table-cell break-all">{user.email || "—"}</AdminTd>
                                    <AdminTd>
                                        <UserRolesPanel
                                            userId={user.id}
                                            userName={user.name}
                                            initialRoles={user.roles}
                                            allRoles={allRoles}
                                        />
                                    </AdminTd>
                                    <AdminTd>
                                        <DeleteUserButton
                                            user={{ id: user.id, name: user.name }}
                                            isSelf={user.id === me.id}
                                        />
                                    </AdminTd>
                                </AdminRow>
                            ))
                        )}
                    </tbody>
                </AdminTable>
            </AdminTableContainer>
        </div>
    );
}
