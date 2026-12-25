import { Suspense } from "react";
import { getTranslations } from "@/i18n/messages";
import FeatureCard from "@/components/feature-card";
import PageShell from "@/components/page-shell";
import PageTitle from "@/components/page-title";
import LatestPosts from "./latest-posts";
import { getPublicSettings } from "@/api/settings";
import { resolveHomeFeatures } from "@/libs/home-features";
import { resolveEnabledFeatures, isFeatureEnabled } from "@/libs/enabled-features";

// 卡片網格欄數跟著卡片數（data-count）走：instance 關掉功能後只剩 1~2 張時不要被拉成超寬卡片，
// 剛好 4 張時桌機排一列（與下方文章區同寬）、窄螢幕 2x2，不走 3+1 的孤兒列。
// 手機兩張以上就排兩欄（卡片在手機只留 icon＋標題）。
// 用 CSS 判斷：打包時產生的 HTML 列著全部卡片，伺服器依設定挑完只要改數字（rust-frontend/src/pages.rs 的 `home_cards`）
const GRID = "grid gap-3 sm:gap-4 grid-cols-2 lg:grid-cols-3 data-[count=1]:grid-cols-1 data-[count=1]:max-w-sm data-[count=1]:mx-auto data-[count=2]:grid-cols-2 data-[count=2]:max-w-3xl data-[count=2]:mx-auto data-[count=4]:lg:grid-cols-4";

export default async function ProjectIntro() {
    const [t, settings] = await Promise.all([
        getTranslations("Home"),
        getPublicSettings(),
    ]);
    // 卡片清單 = home_features（顯示+排序）∩ enabled_features（instance 功能開關）
    const enabled = resolveEnabledFeatures(settings.enabled_features);
    const features = resolveHomeFeatures(settings.home_features)
        .filter((f) => isFeatureEnabled(enabled, f.feature));
    const showBlog = isFeatureEnabled(enabled, "blog");

    return (
        <PageShell width="wide" className="flex flex-col gap-10">
            {/* Hero：只留標題＋一句介紹。不放大 logo（左上角導覽列已有一個，同畫面會出現兩次），
                也不寫技術棧（訪客不在意，/about 的技術棧區已列） */}
            <section className="flex flex-col items-center gap-4 pt-4 sm:pt-10">
                <PageTitle variant="hero" title={t("title")} description={t("tagline")} />
            </section>

            {/* 功能卡片 */}
            {features.length > 0 && (
                <section data-count={features.length} className={GRID}>
                    {features.map(({ key, href, icon, feature }) => (
                        <FeatureCard
                            key={key}
                            href={href}
                            icon={icon}
                            title={t(`features.${key}.title`)}
                            desc={t(`features.${key}.desc`)}
                            compactOnMobile
                            card={{ key, feature }}
                        />
                    ))}
                </section>
            )}

            {/* 最新文章：blog 功能關閉的 instance 不顯示；用 Suspense 讓 hero 先出來 */}
            {showBlog && (
                <Suspense fallback={<LatestPostsSkeleton />}>
                    <LatestPosts />
                </Suspense>
            )}
        </PageShell>
    );
}

function LatestPostsSkeleton() {
    return (
        <section className="flex flex-col gap-4">
            <div className="h-7 w-28 rounded-md bg-neutral-200 dark:bg-neutral-700 animate-pulse" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[0, 1, 2, 3].map((i) => (
                    <div key={i} className={`h-36 rounded-xl bg-white dark:bg-neutral-800 shadow-md animate-pulse ${i === 3 ? "hidden sm:block lg:hidden" : ""}`} />
                ))}
            </div>
        </section>
    );
}
