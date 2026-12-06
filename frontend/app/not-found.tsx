import Link from "next/link";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

// locale 之外的最後防線（有 locale prefix 的 404 走 (public)/not-found.tsx）。
// 這裡沒有 locale segment，getTranslations 會落在 i18n/request.ts 的 defaultLocale，
// 但文案仍走 messages —— 不寫死中文，三語系共用同一份 key。
// 打錯的網址與不存在的文章（proxy rewrite）實際上都是這一頁，是最常被看到的 404。

// 只有根層 not-found 支援 metadata；以前沒給，分頁標題只剩站名
export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations("NotFound");
    return { title: t("title") };
}

export default async function NotFound() {
    const t = await getTranslations("NotFound");

    return (
        <main className="flex flex-col items-center justify-center min-h-[80svh] gap-4 text-center px-4">
            {/* 大字 404 是視覺主體；h1 給螢幕閱讀器與大綱一個真正的標題（以前 h1 只有「404」三個字） */}
            <p className="text-6xl font-bold text-neutral-300 dark:text-neutral-600" aria-hidden="true">404</p>
            <h1 className="text-xl font-semibold text-neutral-800 dark:text-neutral-100">{t("title")}</h1>
            <p className="text-neutral-500 dark:text-neutral-400">{t("description")}</p>
            <Link href="/" className="px-4 py-2 bg-primary-700 text-white rounded-lg hover:bg-primary-800 transition-colors">
                {t("backHome")}
            </Link>
        </main>
    );
}
