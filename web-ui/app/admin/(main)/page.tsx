import { cache, Suspense } from "react";
import { Link } from "@/runtime/router";
import { rethrowInterrupt } from "@/runtime/interrupt";
import type { Metadata } from "@/types";
import { FileText, Users, MessageSquare, Radio, Mail, type LucideIcon } from "lucide-react";
import PageHeader from "@/components/admin/page-header";
import { getAdminOverview } from "@/api/stats";
import { adminNavGroups, filterNavByPermissions } from "@/components/admin/nav";
import { getMyPermissions } from "@/libs/admin-permissions";
import { getPublicSettings } from "@/api/settings";
import { resolveEnabledFeatures, isFeatureEnabled } from "@/libs/enabled-features";
import type { AdminOverview } from "@/types";

export const metadata: Metadata = {
    title: "儀表板",
    description: "後台總覽",
};

const PULSE = "bg-neutral-200 dark:bg-neutral-700 rounded-sm animate-pulse";

interface Stat {
    label: string;
    href: string;
    icon: LucideIcon;
    // 權限 / 功能開關與後端 `admin_overview` 的門檻相同：在這裡過濾是為了骨架立刻畫出正確的卡片數
    permission: string;
    feature?: string;
    field: keyof AdminOverview;
}

const STATS: Stat[] = [
    { label: "文章", href: "/admin/blogs", icon: FileText, permission: "blog:read", feature: "blog", field: "blogs" },
    { label: "文章留言", href: "/admin/blog-comments", icon: MessageSquare, permission: "comment:read", feature: "blog", field: "blog_comments" },
    { label: "訪客留言", href: "/admin/messages", icon: Mail, permission: "message:read", feature: "message", field: "messages" },
    { label: "會員", href: "/admin/members", icon: Users, permission: "member:read", field: "members" },
    { label: "線上連線", href: "/admin/ws", icon: Radio, permission: "ws:read", field: "connections" },
];

// 所有卡片共用同一個請求（libs/backend.ts 合併同時進行的相同 GET）：後端一支端點回齊、只寫一筆稽核
const loadOverview = cache(getAdminOverview);

// 數值列與提示列的高度（text-3xl 行高 = h-9、提示列 h-4）：骨架、成功、失敗三態共用，串流替換時卡片不跳
const VALUE_ROW = "h-9 text-3xl font-bold text-neutral-800 dark:text-neutral-100";
const HINT_ROW = "h-4 text-xs";

/**
 * 單卡取值（各卡包自己的 Suspense，頁框不等數字）。
 * 失敗與「0」要分得出來：失敗或欄位缺漏顯示 — 並在提示列標「載入失敗」。
 */
async function StatValue({ field }: { field: Stat["field"] }) {
    let value: number | null = null;
    try {
        value = (await loadOverview())[field] ?? null;
    } catch (e) {
        // redirect() / notFound() 要繼續往外丟（401 由 libs/backend.ts 直接離開頁面，不會到這裡）
        rethrowInterrupt(e);
    }
    return (
        <>
            <div className={VALUE_ROW}>{value ?? "—"}</div>
            <div className={HINT_ROW}>
                {value === null && <span className="text-red-600 dark:text-red-400">載入失敗</span>}
            </div>
        </>
    );
}

function StatValueSkeleton() {
    return (
        <>
            <div className="h-9 flex items-center">
                <div className={`h-7 w-12 ${PULSE}`} />
            </div>
            <div className={HINT_ROW} />
        </>
    );
}

function StatCard({ label, href, icon: Icon, field }: Stat) {
    return (
        <Link
            href={href}
            className="flex flex-col gap-2 p-5 bg-white dark:bg-neutral-900 rounded-lg shadow-sm border border-neutral-200 dark:border-neutral-700 hover:border-primary-400 dark:hover:border-primary-500 hover:shadow-md transition-[border-color,box-shadow]"
        >
            <div className="flex items-center gap-2 text-neutral-500 dark:text-neutral-400">
                <Icon size={16} />
                <span className="text-sm">{label}</span>
            </div>
            <Suspense fallback={<StatValueSkeleton />}>
                <StatValue field={field} />
            </Suspense>
        </Link>
    );
}

/** `?denied=` 的權限轉成頁名（同一權限可能對應多頁，例如 blog:read）；格式不對就不顯示，避免把任意字串印上頁面 */
function deniedNotice(raw: string | string[] | undefined): string | null {
    const permission = typeof raw === "string" ? raw : null;
    if (!permission || !/^[a-z_]+:[a-z_]+$/.test(permission)) return null;
    const pages = adminNavGroups.flatMap(g => g.items).filter(i => i.permission === permission).map(i => i.label);
    const what = pages.length ? `「${pages.join("、")}」` : "剛才的頁面";
    return `你沒有開啟${what}的權限（需要 ${permission}），已帶回儀表板。需要的話請超級管理員在「角色」頁設定。`;
}

export default async function AdminDashboardPage({ searchParams }: { searchParams: Promise<{ denied?: string | string[] }> }) {
    const notice = deniedNotice((await searchParams).denied);
    // 第一次打開時兩者都隨頁面帶下來（boot），頁框立即出來；之後換頁只會多打一次 /admin/auth/me
    const [permissions, publicSettings] = await Promise.all([
        getMyPermissions(),
        getPublicSettings(),
    ]);
    const enabledFeatures = resolveEnabledFeatures(publicSettings.enabled_features);

    const stats = STATS.filter(
        (s) => permissions.includes(s.permission) && isFeatureEnabled(enabledFeatures, s.feature),
    );

    const navGroups = filterNavByPermissions(adminNavGroups, permissions, enabledFeatures);

    return (
        <div className="flex flex-col gap-8">
            <PageHeader title="儀表板" />

            {notice && (
                <p role="status" className="-mt-4 rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
                    {notice}
                </p>
            )}

            {/* 即時統計快照 */}
            <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
                {stats.map((s) => (
                    <StatCard key={s.label} {...s} />
                ))}
            </section>

            {/* 依分組的快速入口 */}
            <section className="flex flex-col gap-6">
                {navGroups.map((group) => {
                    const Icon = group.icon;
                    return (
                        <div key={group.label} className="flex flex-col gap-3">
                            <h2 className="flex items-center gap-2 text-sm font-semibold text-neutral-500 dark:text-neutral-400">
                                <Icon size={16} />
                                {group.label}
                            </h2>
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                                {group.items.map((item) => (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        className="px-4 py-3 text-sm font-medium text-neutral-700 dark:text-neutral-200 bg-white dark:bg-neutral-900 rounded-lg border border-neutral-200 dark:border-neutral-700 hover:border-primary-400 dark:hover:border-primary-500 hover:text-primary-700 dark:hover:text-primary-400 transition-colors"
                                    >
                                        {item.label}
                                    </Link>
                                ))}
                            </div>
                        </div>
                    );
                })}
            </section>

            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                統計為載入當下快照；線上連線為記憶體即時值，伺服器重啟後歸零。
            </p>
        </div>
    );
}
