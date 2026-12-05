'use client'

import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import PageShell from '@/components/page-shell'
import PageTitle from '@/components/page-title'
import { PublicPendingButton } from '@/components/pending-button'

/** 取 OAuth 授權網址；失敗回 false（呼叫端顯示錯誤，以前是靜默 return、按了完全沒反應） */
async function handleLogin(provider: string, redirectTo: string | null): Promise<boolean> {
    const qs = redirectTo ? `?redirect=${encodeURIComponent(redirectTo)}` : ''
    try {
        const res = await fetch(`/api/auth/${provider}${qs}`)
        if (!res.ok) return false
        const { url } = await res.json()
        if (typeof url !== 'string' || !url) return false
        window.location.href = url
        return true
    } catch {
        return false
    }
}

function LoginContent() {
    const searchParams = useSearchParams()
    const t = useTranslations('Login')
    const error = searchParams.get('error')
    const redirectTo = searchParams.get('redirect')
    const [pending, setPending] = useState(false)
    const [startFailed, setStartFailed] = useState(false)

    const errorMsg = startFailed
        ? t('errorDefault')
        : error
            ? (error === 'oauth_failed' ? t('errorOauthFailed') : error === 'oauth_denied' ? t('errorOauthDenied') : t('errorDefault'))
            : null

    const startGoogle = async () => {
        if (pending) return
        setPending(true)
        setStartFailed(false)
        // 成功時頁面直接跳去 Google，pending 保持到離開為止（避免跳轉前的空窗又被連點）
        if (!(await handleLogin('google', redirectTo))) {
            setStartFailed(true)
            setPending(false)
        }
    }

    return (
        <PageShell width="form" className="flex flex-col items-center gap-4">
            <PageTitle title={t('title')} />
            {errorMsg && (
                <p role="alert" className="text-red-600 dark:text-red-400 text-sm">{errorMsg}</p>
            )}
            <div className="flex flex-col gap-3 w-64">
                <PublicPendingButton
                    onClick={startGoogle}
                    pending={pending}
                    className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50 dark:bg-neutral-800 dark:text-white dark:border-neutral-600 dark:hover:bg-neutral-700 transition-colors"
                >
                    {t('googleLogin')}
                </PublicPendingButton>
                <button
                    disabled
                    className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-neutral-200 bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500 dark:border-neutral-700 cursor-not-allowed"
                >
                    {/* 括號放在翻譯裡：中日文用全形、英文用半形 */}
                    {t('githubLogin')} <span className="text-xs">{t('comingSoon')}</span>
                </button>
                <button
                    disabled
                    className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-neutral-200 bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500 dark:border-neutral-700 cursor-not-allowed"
                >
                    {t('lineLogin')} <span className="text-xs">{t('comingSoon')}</span>
                </button>
            </div>
        </PageShell>
    )
}

export default function LoginPage() {
    return (
        <Suspense>
            <LoginContent />
        </Suspense>
    )
}
