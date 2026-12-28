import { useState, useTransition } from 'react'
import { useSearchParams } from '@/runtime/router'
import { useRouter, usePathname } from '@/i18n/navigation'
import { useTranslations } from 'use-intl'
import { navigateWithProgress } from '@/components/navigation-progress'
import type { NamedTag } from '@/libs/blog-tags'

/** 標籤會一直增加：先列篇數最多的這些，其餘收在「更多」裡 */
const COLLAPSED_COUNT = 15

interface Props {
    /** 依篇數多到少 */
    tags: (NamedTag & { count: number })[]
    /** 選中的標籤代號 */
    selectedTag: string | null
    // sidebar：桌機右側直向；bar：手機上方橫向可捲動
    variant?: 'sidebar' | 'bar'
    /** 「全部」旁的篇數（側欄才顯示）＝範圍內文章總數，由 web-server/src/page.rs 的 `tag_bar` 給；不能拿各標籤加總（多標籤重複算、沒標籤漏算）。null＝不顯示 */
    totalCount?: number | null
}

export default function TagFilterBar({ tags, selectedTag, variant = 'sidebar', totalCount = null }: Props) {
    const router = useRouter()
    const pathname = usePathname()
    const searchParams = useSearchParams()
    const t = useTranslations('BlogList')
    const [isPending, startTransition] = useTransition()
    const [expanded, setExpanded] = useState(false)

    function navigate(params: URLSearchParams) {
        startTransition(() => {
            navigateWithProgress(() => router.push(`${pathname}?${params.toString()}`))
        })
    }

    function selectTag(tag: string) {
        const params = new URLSearchParams(searchParams.toString())
        params.delete('page')
        if (selectedTag === tag) {
            params.delete('tag')
        } else {
            params.set('tag', tag)
        }
        navigate(params)
    }

    function clearTag() {
        const params = new URLSearchParams(searchParams.toString())
        params.delete('page')
        params.delete('tag')
        navigate(params)
    }

    // 選中的標籤排在後面也要看得到，不然不知道自己在篩什麼
    const shown = expanded ? tags : tags.filter((tag, i) => i < COLLAPSED_COUNT || tag.slug === selectedTag)
    const hiddenCount = tags.length - shown.length

    const isBar = variant === 'bar'
    const container = isBar
        // 右緣淡出：提示還能往右滑（手機上最後一顆常被切一半，看不出可以捲）
        ? 'flex gap-1.5 overflow-x-auto pb-1 pr-6 mask-[linear-gradient(to_right,black_calc(100%-2rem),transparent)]'
        : 'sticky top-2 flex flex-col gap-1.5'

    const btnBase = `text-xs font-semibold px-2.5 py-1 rounded transition-colors ${
        isBar ? 'whitespace-nowrap shrink-0 border' : 'flex items-center justify-between gap-2 text-left'
    }`
    // 選中＝實心主色；沒選中＝不填色（側欄）／中性外框（手機橫條）。兩者都填主色淺底的話，
    // 深色模式只差 primary-900 → 700，一整排看不出選了哪個
    const selectedCls = isBar ? 'border-primary-700 bg-primary-700 text-white' : 'bg-primary-700 text-white'
    const idleCls = isBar
        ? 'border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-primary-500 dark:hover:border-primary-400'
        : 'text-neutral-700 dark:text-neutral-200 hover:bg-primary-100 dark:hover:bg-primary-900/60'
    const countCls = (selected: boolean) =>
        `tabular-nums font-normal shrink-0 ${selected ? '' : 'text-neutral-500 dark:text-neutral-400'}`


    return (
        <div className={`${container} ${isPending ? 'opacity-50 pointer-events-none' : ''}`}>
            <button
                onClick={clearTag}
                aria-pressed={selectedTag === null}
                className={`${btnBase} ${selectedTag === null ? selectedCls : idleCls}`}
            >
                <span>{t('all')}</span>
                {!isBar && totalCount !== null && <span className={countCls(selectedTag === null)}>{totalCount}</span>}
            </button>
            {shown.map(({ slug, name, count }) => (
                <button
                    key={slug}
                    onClick={() => selectTag(slug)}
                    aria-pressed={selectedTag === slug}
                    className={`${btnBase} ${selectedTag === slug ? selectedCls : idleCls}`}
                >
                    <span className={isBar ? '' : 'truncate'}>{name}</span>
                    {!isBar && <span className={countCls(selectedTag === slug)}>{count}</span>}
                </button>
            ))}
            {(expanded || hiddenCount > 0) && (
                <button
                    onClick={() => setExpanded(!expanded)}
                    aria-expanded={expanded}
                    className={`${btnBase} ${isBar ? idleCls : 'text-primary-700 dark:text-primary-300 hover:underline'}`}
                >
                    {expanded ? t('fewerTags') : t('moreTags', { count: hiddenCount })}
                </button>
            )}
        </div>
    )
}
