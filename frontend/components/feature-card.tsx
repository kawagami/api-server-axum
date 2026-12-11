import { Link } from "@/i18n/navigation";
import { Lock, type LucideIcon } from "lucide-react";

interface FeatureCardProps {
    href: string;
    icon: LucideIcon;
    title: string;
    desc: string;
    /** 給了就在標題旁標「需登入」之類的提示（首頁的會員功能，訪客點了會被導去登入頁） */
    loginBadge?: string;
    /**
     * 手機（< sm）只留 icon＋標題、不顯示描述，給兩欄網格用。
     * 首頁 6 張卡全寬直排約 800px，最新文章被擠到第二、三屏（2026-12-11 巡檢）
     */
    compactOnMobile?: boolean;
}

// 首頁 / 工具 / 遊戲 index 頁共用的功能卡片
export default function FeatureCard({ href, icon: Icon, title, desc, loginBadge, compactOnMobile = false }: FeatureCardProps) {
    return (
        <Link
            href={href}
            className={`group flex flex-col bg-white dark:bg-neutral-800 shadow-md rounded-xl hover:shadow-lg transition-shadow duration-300 ${
                compactOnMobile ? "p-4 sm:p-5" : "p-5"
            }`}
        >
            {/* 手機精簡卡：icon 在上、標題在下 —— 並排時半寬卡只剩約 90px 給標題，日文「単語チャ／レンジ」被斷得很碎 */}
            <div className={compactOnMobile ? "flex flex-col items-start gap-2 sm:mb-2 sm:flex-row sm:items-center sm:gap-3" : "flex items-center gap-3 mb-2"}>
                <span className="flex items-center justify-center w-10 h-10 shrink-0 rounded-lg bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300">
                    <Icon size={20} aria-hidden="true" />
                </span>
                <h2 className={`min-w-0 ${compactOnMobile ? "text-base sm:text-lg" : "text-lg"} font-semibold leading-snug text-neutral-800 dark:text-neutral-100 group-hover:text-primary-700 dark:group-hover:text-primary-300 transition-colors`}>
                    {title}
                    {loginBadge && (
                        // 手機精簡卡寬度不夠放字：只留鎖頭，文字給螢幕閱讀器與滑鼠提示
                        <span
                            title={loginBadge}
                            className="ml-2 inline-flex translate-y-[-0.1em] items-center gap-1 rounded-sm border border-neutral-300 dark:border-neutral-600 px-1.5 py-0.5 align-middle text-xs font-normal text-neutral-600 dark:text-neutral-300"
                        >
                            <Lock size={11} aria-hidden="true" />
                            <span className={compactOnMobile ? "sr-only sm:not-sr-only" : ""}>{loginBadge}</span>
                        </span>
                    )}
                </h2>
            </div>
            <p className={`text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed ${compactOnMobile ? "hidden sm:block" : ""}`}>
                {desc}
            </p>
        </Link>
    );
}
