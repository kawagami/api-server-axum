import {
    KeyRound,
    CaseSensitive,
    TimerReset,
    CalendarDays,
    Calculator,
    Swords,
    Crown,
    Grid3x3,
    CircleDot,
    EyeOff,
    Castle,
    Wheat,
    Tent,
    Flame,
    Banknote,
    Grid2x2Check,
    LayoutDashboard,
    User,
    Bell,
    Utensils,
    type LucideIcon,
} from "lucide-react";

// 工具 / 遊戲 / 會員功能清單的單一來源：header 下拉、/tools 與 /games index 頁、dashboard 共用。
// 新增項目只要加一行（labelKey 對應 Header namespace、key 對應 ToolsHub/GamesHub/Dashboard 的 items）
// feature = 所屬的 instance 功能開關（libs/enabled-features.ts）；省略 = 核心項目不受控
export interface SiteNavItem {
    key: string;
    href: string;
    labelKey: string;
    icon: LucideIcon;
    feature?: string;
}

export const TOOLS: readonly SiteNavItem[] = [
    { key: "newPassword", href: "/tools/new-password", labelKey: "toolNewPassword", icon: KeyRound, feature: "tools" },
    { key: "convertText", href: "/tools/convert-text", labelKey: "toolConvertText", icon: CaseSensitive, feature: "tools" },
    { key: "timers", href: "/tools/timers", labelKey: "toolTimers", icon: TimerReset, feature: "tools" },
    { key: "roster", href: "/tools/roster", labelKey: "toolRoster", icon: CalendarDays, feature: "roster" },
    { key: "fgo", href: "/tools/fgo", labelKey: "toolFgo", icon: Calculator, feature: "tools" },
] as const;

export const GAMES: readonly SiteNavItem[] = [
    { key: "chess", href: "/games/chess", labelKey: "gameChess", icon: Swords, feature: "games" },
    { key: "westernChess", href: "/games/western-chess", labelKey: "gameWesternChess", icon: Crown, feature: "games" },
    { key: "gomoku", href: "/games/gomoku", labelKey: "gameGomoku", icon: Grid3x3, feature: "games" },
    { key: "go", href: "/games/go", labelKey: "gameGo", icon: CircleDot, feature: "games" },
    { key: "banqi", href: "/games/banqi", labelKey: "gameBanqi", icon: EyeOff, feature: "games" },
    { key: "avalon", href: "/games/avalon", labelKey: "gameAvalon", icon: Castle, feature: "games" },
    { key: "farm", href: "/games/farm", labelKey: "gameFarm", icon: Wheat, feature: "games" },
    { key: "colony", href: "/games/colony", labelKey: "gameColony", icon: Tent, feature: "games" },
    { key: "nightWatch", href: "/games/night-watch", labelKey: "gameNightWatch", icon: Flame, feature: "games" },
    { key: "salaryThief", href: "/games/salary-thief", labelKey: "gameSalaryThief", icon: Banknote, feature: "games" },
    { key: "sudoku", href: "/games/sudoku", labelKey: "gameSudoku", icon: Grid2x2Check, feature: "games" },
] as const;

export const MEMBER_LINKS: readonly SiteNavItem[] = [
    { key: "dashboard", href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
    { key: "profile", href: "/profile", labelKey: "profile", icon: User },
    { key: "notifications", href: "/dashboard/notifications", labelKey: "notifications", icon: Bell },
    { key: "foodLog", href: "/food-log", labelKey: "foodLog", icon: Utensils, feature: "food_log" },
] as const;

/** 依 instance 功能開關過濾導航項目（enabled 來自 resolveEnabledFeatures，null = 全開） */
export function filterNavByFeatures(
    items: readonly SiteNavItem[],
    enabled: string[] | null,
): SiteNavItem[] {
    if (enabled === null) return [...items];
    return items.filter((item) => !item.feature || enabled.includes(item.feature));
}
