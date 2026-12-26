import { cache } from "react";
import { redirect } from "@/runtime/interrupt";
import { getMe } from "@/api/auth";
import type { AuthUser } from "@/types";

/**
 * 目前登入管理員（id / name / permissions / is_super_admin，super_admin 的 permissions 含全部）。
 * 外框、各頁 guard 與頁面會同時要，由 libs/backend.ts 合併成一次 /admin/auth/me。
 */
export const getCurrentAdmin = cache(async (): Promise<AuthUser> => getMe());

/** 目前登入管理員的 permissions。 */
export async function getMyPermissions(): Promise<string[]> {
    return (await getCurrentAdmin()).permissions;
}

/**
 * 頁面 guard：缺對應權限就導回後台首頁（避免直接打 URL 繞過選單過濾）。
 * 帶 `?denied=權限` 讓儀表板說明為什麼被帶回來 —— 無聲跳回的話看不出是沒權限還是壞掉。
 */
export async function requirePermission(permission: string): Promise<void> {
    const permissions = await getMyPermissions();
    if (!permissions.includes(permission)) {
        redirect(`/admin?denied=${encodeURIComponent(permission)}`);
    }
}
