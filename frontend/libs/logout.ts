// 登出：cookie 是 httpOnly，由伺服器清
import { getLocale } from "@/i18n/messages";
import { leaveAfter } from "@/runtime/router";

async function clearCookies(): Promise<void> {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    if (!res.ok) throw new Error(`logout ${res.status}`);
}

/** 後台 */
export const clearSession = () => leaveAfter(clearCookies(), "/admin/login");
/** 會員 */
export const logout = async () => leaveAfter(clearCookies(), `/${await getLocale()}/login`);
