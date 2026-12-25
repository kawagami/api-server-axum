// `next/cache`、`next/headers` 的瀏覽器版
import { boot } from "../boot";
import { revalidate } from "./navigation";

/** 部落格的快取由 Rust 伺服器在轉送寫入時清掉；瀏覽器這邊只有隨頁面帶下來的設定要丟 */
export function updateTag(tag: string): void {
    if (tag === "settings") boot.settings = null;
}

/** 重抓目前這頁；`layout` 連外框一起（主題、導覽選單） */
export function revalidatePath(_path: string, type?: "layout" | "page"): void {
    revalidate(type === "layout");
}

/** 登入用的 cookie 是 httpOnly、瀏覽器端讀不到：有登入就給一個佔位值，真正的 token 由 Rust 伺服器轉送時補上 */
export async function cookies() {
    const all = new Map<string, string>();
    if (!import.meta.env.SSR) {
        for (const c of document.cookie.split("; ")) all.set(c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1));
    }
    if (boot.member) all.set("access_token", "httpOnly");
    return {
        get: (name: string) => (all.has(name) ? { name, value: all.get(name)! } : undefined),
        has: (name: string) => all.has(name),
    };
}
