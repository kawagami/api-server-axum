"use client"

import { useTransition } from 'react'
import { useRouter, usePathname } from '@/i18n/navigation'
import { useTranslations } from 'next-intl'
import { navigateWithProgress } from '@/components/navigation-progress'

// 清除 tag / 關鍵字 / 分頁（保留 author，因它在路徑而非 query）。空狀態與篩選結果列共用
export default function BlogEmptyReset({ className = 'mt-3' }: { className?: string }) {
    const router = useRouter()
    const pathname = usePathname()
    const t = useTranslations('BlogList')
    const [isPending, startTransition] = useTransition()

    return (
        <button
            onClick={() => startTransition(() => navigateWithProgress(() => router.push(pathname)))}
            disabled={isPending}
            className={`${className} text-sm font-semibold text-primary-700 dark:text-primary-300 hover:underline disabled:opacity-50`}
        >
            {t('clearFilters')}
        </button>
    )
}
