import { cache } from "react";
import { redirect } from "next/navigation";
import { getMe } from "@/api/auth";
import type { AuthUser } from "@/types";

/**
 * 目前登入管理員（id / name / permissions / is_super_admin，super_admin 的 permissions 含全部）。
 * 以 React cache() 去重：同一次請求內 layout + 各頁 guard/頁面只實際打一次 /admin/auth/me。
 */
export const getCurrentAdmin = cache(async (): Promise<AuthUser> => getMe());

/** 目前登入管理員的 permissions。 */
export async function getMyPermissions(): Promise<string[]> {
    return (await getCurrentAdmin()).permissions;
}

/**
 * 頁面 guard：缺對應權限就導回後台首頁（避免直接打 URL 繞過選單過濾）。
 * 帶 `?denied=權限` 讓儀表板說明為什麼被帶回來 —— 以前無聲跳回，看不出是沒權限還是壞掉（2026-12-11 巡檢）。
 */
export async function requirePermission(permission: string): Promise<void> {
    const permissions = await getMyPermissions();
    if (!permissions.includes(permission)) {
        redirect(`/admin?denied=${encodeURIComponent(permission)}`);
    }
}
