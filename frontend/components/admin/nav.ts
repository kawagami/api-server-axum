import {
    FileText,
    Users,
    TrendingUp,
    Wrench,
    ScrollText,
    Settings,
    type LucideIcon,
} from "lucide-react";

export interface AdminNavItem {
    label: string;
    href: string;
    // 顯示此入口所需的權限（xxx:read）；省略＝所有登入管理員皆可見（如修改密碼）
    permission?: string;
    // 所屬的 instance 功能開關（libs/enabled-features.ts）；省略＝核心項目不受控
    feature?: string;
}

export interface AdminNavGroup {
    label: string;
    icon: LucideIcon;
    items: AdminNavItem[];
}

// Admin 導航單一來源：sidebar 與首頁 quick links 共用
export const adminNavGroups: AdminNavGroup[] = [
    {
        label: "內容",
        icon: FileText,
        items: [
            { label: "文章", href: "/admin/blogs", permission: "blog:read", feature: "blog" },
            { label: "文章留言", href: "/admin/blog-comments", permission: "comment:read", feature: "blog" },
            { label: "訪客留言", href: "/admin/messages", permission: "message:read", feature: "message" },
            { label: "圖片", href: "/admin/images", permission: "image:read", feature: "blog" },
            { label: "單字題庫", href: "/admin/vocab", permission: "vocab:read", feature: "vocab" },
        ],
    },
    {
        label: "股票",
        icon: TrendingUp,
        items: [
            { label: "異動列表", href: "/admin/stocks/list", permission: "stock:read", feature: "stocks" },
            { label: "回購計畫", href: "/admin/stocks/get-buyback-plans", permission: "stock:read", feature: "stocks" },
            { label: "未完成回購", href: "/admin/stocks/get-unfinished-buyback-price-gap", permission: "stock:read", feature: "stocks" },
            { label: "當日全部", href: "/admin/stocks/stock-day-all", permission: "stock:read", feature: "stocks" },
        ],
    },
    {
        label: "會員與權限",
        icon: Users,
        items: [
            { label: "會員列表", href: "/admin/members", permission: "member:read" },
            { label: "管理員", href: "/admin/users", permission: "user:read" },
            { label: "角色", href: "/admin/roles", permission: "role:read" },
        ],
    },
    {
        label: "工具",
        icon: Wrench,
        items: [
            { label: "WebSocket 連線", href: "/admin/ws", permission: "ws:read" },
            { label: "檔案直傳", href: "/admin/transfer", permission: "ws:read", feature: "file_transfer" },
            { label: "對局總覽", href: "/admin/games", permission: "game:read", feature: "games" },
            { label: "Torrent 下載", href: "/admin/torrents", permission: "torrent:read", feature: "torrents" },
            { label: "Torrent 搜尋", href: "/admin/torrents/search", permission: "torrent:read", feature: "torrents" },
        ],
    },
    {
        label: "觀測",
        icon: ScrollText,
        items: [
            { label: "政府標案", href: "/admin/gov_tenders", permission: "gov_tender:read", feature: "gov_tenders" },
            { label: "到訪統計", href: "/admin/stats", permission: "stat:read" },
            { label: "系統指標", href: "/admin/metrics", permission: "metric:read" },
            { label: "系統日誌", href: "/admin/logs", permission: "log:read" },
            { label: "操作紀錄", href: "/admin/audit_logs", permission: "audit:read" },
        ],
    },
    {
        label: "設定",
        icon: Settings,
        items: [
            { label: "一般設定", href: "/admin/settings", permission: "setting:read" },
            { label: "平台設定", href: "/admin/platform", permission: "platform:read" },
            { label: "修改密碼", href: "/admin/change-password" },
            { label: "Passkey 管理", href: "/admin/passkeys" },
        ],
    },
];

/**
 * 依權限＋instance 功能開關過濾導航：保留無 permission 標記或權限符合、且功能未被關閉的項目；
 * 項目全被過濾掉的分組整組移除。super_admin 的 permissions 含全部權限 → 全見。
 * enabledFeatures 來自 resolveEnabledFeatures（null = 全開）。
 * 純函式，供 sidebar（client）與首頁 quick links（server）共用。
 */
export function filterNavByPermissions(
    groups: AdminNavGroup[],
    permissions: string[],
    enabledFeatures: string[] | null = null,
): AdminNavGroup[] {
    const allowed = new Set(permissions);
    return groups
        .map(group => ({
            ...group,
            items: group.items.filter(item =>
                (!item.permission || allowed.has(item.permission)) &&
                (!item.feature || enabledFeatures === null || enabledFeatures.includes(item.feature))
            ),
        }))
        .filter(group => group.items.length > 0);
}

/**
 * 當前路徑對應的選單項 href：取**最長**的前綴匹配（`/admin/torrents/search` 命中「Torrent 搜尋」而不是
 * 「Torrent 下載」）。比對以整段為單位，`/admin/torrentsX` 不算 `/admin/torrents`。查不到回 null。
 * 2026-12-08 前 sidebar 用裸 `startsWith`，巢狀的兩個選單項會同時亮。
 */
export function activeNavHref(groups: AdminNavGroup[], pathname: string): string | null {
    let best: string | null = null;
    for (const group of groups) {
        for (const { href } of group.items) {
            const hit = pathname === href || pathname.startsWith(`${href}/`);
            if (hit && (best === null || href.length > best.length)) best = href;
        }
    }
    return best;
}
