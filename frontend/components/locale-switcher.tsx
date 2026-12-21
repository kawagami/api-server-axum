"use client";

import { useLocale } from 'next-intl';
import { useRouter, usePathname } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { navigateWithProgress } from '@/components/navigation-progress';

const LOCALE_LABELS: Record<string, string> = {
    'zh-TW': '繁中',
    'ja': '日本語',
    'en': 'EN',
};

export default function LocaleSwitcher() {
    const locale = useLocale();
    const router = useRouter();
    const pathname = usePathname();

    const handleChange = (next: string) => {
        if (next === locale) return;
        // 帶著 hash 走：排班的分享連結（/tools/roster/view#…）整份資料都在 hash，丟掉就變空白頁
        navigateWithProgress(() => router.replace(pathname + window.location.hash, { locale: next }));
    };

    return (
        <div className="flex shrink-0 items-center text-sm">
            {routing.locales.map((l, i) => (
                <span key={l} className="flex items-center">
                    {i > 0 && <span className="text-neutral-400 dark:text-neutral-600">|</span>}
                    {/* px/py 撐開點擊範圍（只有字的大小的話約 20px 高） */}
                    <button
                        onClick={() => handleChange(l)}
                        lang={l}
                        aria-current={locale === l ? 'true' : undefined}
                        className={`whitespace-nowrap rounded-sm px-1.5 py-2 ${locale === l
                            ? 'font-bold text-primary-700 dark:text-primary-400'
                            : 'text-neutral-600 hover:text-primary-700 dark:text-neutral-400 dark:hover:text-primary-400'
                        }`}
                    >
                        {LOCALE_LABELS[l]}
                    </button>
                </span>
            ))}
        </div>
    );
}
