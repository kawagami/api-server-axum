import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { NextRequest } from 'next/server'
import { AUTH_TIMEOUT_MS, backendFetch, path } from '@/libs/backend'
import { setMemberSessionCookies, type MemberTokens } from '@/libs/member-session'
import { safeRedirectPath } from '@/libs/safe-redirect'

// 同 /api/auth/[provider]：擋掉用 %2F 編碼把 provider 變成路徑片段的代理用法
const PROVIDERS = ['google', 'github', 'line'] as const

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ provider: string }> }
) {
    const { provider } = await params
    if (!PROVIDERS.includes(provider as (typeof PROVIDERS)[number])) {
        redirect('/login?error=oauth_failed')
    }
    const { searchParams } = request.nextUrl

    const code = searchParams.get('code')
    const state = searchParams.get('state')
    const error = searchParams.get('error')

    if (error || !code || !state) {
        redirect('/login?error=oauth_denied')
    }

    // state 必須與發起本次登入時寫下的 cookie 相符，否則這是別人的授權流程被塞進來
    // （login CSRF）。cookie 由 /api/auth/[provider] 寫入，httpOnly 故攻擊者無法設定。
    // 用後即刪，避免殘留讓下一次 callback 意外通過。
    const cookieStore = await cookies()
    const expectedState = cookieStore.get('oauth_state')?.value
    cookieStore.delete('oauth_state')
    if (!expectedState || expectedState !== state) {
        redirect('/login?error=oauth_denied')
    }

    // 後端這一步要再打 provider 的 token 與 userinfo（Google 2 支、GitHub 3 支），用公開端的
    // 10 秒預設會在 provider 稍慢時先斷線：後端的 handler 被 drop、什麼都沒記，使用者只看到空白 500
    // （2026-12-22 線上事故）。逾時 / 連不上一律導回登入頁顯示失敗，不讓例外冒成 500。
    // redirect() 是丟例外實作的，不能放進 try 裡
    const started = Date.now()
    let res: Response
    try {
        res = await backendFetch('POST', path`/oauth/${provider}/exchange`, {
            json: { code, state },
            forwardIp: true,
            timeoutMs: AUTH_TIMEOUT_MS,
        })
    } catch (err) {
        console.error(`[oauth callback] ${provider} exchange 失敗（${Date.now() - started}ms）`, err)
        redirect('/login?error=oauth_failed')
    }

    if (!res.ok) {
        redirect('/login?error=oauth_failed')
    }

    setMemberSessionCookies(cookieStore, (await res.json()) as MemberTokens)

    // Return to the page the member originally tried to reach, if any.
    const dest = cookieStore.get('post_login_redirect')?.value
    cookieStore.delete('post_login_redirect')

    redirect(safeRedirectPath(dest, '/'))
}
