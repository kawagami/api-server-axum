import { Link } from "@/i18n/navigation";
import type { LucideIcon } from "lucide-react";

interface FeatureCardProps {
    href: string;
    icon: LucideIcon;
    title: string;
    desc: string;
    /**
     * 手機（< sm）只留 icon＋標題、不顯示描述，給兩欄網格用。
     * 首頁 5、6 張卡全寬直排會超過一屏，最新文章會被擠到第二、三屏
     */
    compactOnMobile?: boolean;
    /** 首頁卡片的 key 與功能開關：伺服器送出 HTML 前依設定挑卡片用（rust-frontend/src/pages.rs 的 `home_cards`） */
    card?: { key: string; feature?: string };
}

// 首頁 / 工具 / 遊戲 index 頁共用的功能卡片
export default function FeatureCard({ href, icon: Icon, title, desc, compactOnMobile = false, card }: FeatureCardProps) {
    return (
        <Link
            data-card={card?.key}
            data-feature={card?.feature}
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
                </h2>
            </div>
            <p className={`text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed ${compactOnMobile ? "hidden sm:block" : ""}`}>
                {desc}
            </p>
        </Link>
    );
}
