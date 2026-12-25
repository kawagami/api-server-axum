// 對應 frontend/actions/auth.ts（會員）與 app/admin/login/actions.ts（後台）
import { getLocale } from "./intl";
import { leaveAfter } from "./navigation";

async function clearCookies(): Promise<void> {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    if (!res.ok) throw new Error(`logout ${res.status}`);
}

export const clearSession = () => leaveAfter(clearCookies(), "/admin/login");
export const logout = async () => leaveAfter(clearCookies(), `/${await getLocale()}/login`);
