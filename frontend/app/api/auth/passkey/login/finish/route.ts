import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { backendFetch } from '@/libs/backend';
import { loginFailure, setAdminSessionCookie, type AdminTokens } from '@/libs/admin-session';

// 後端回傳與密碼登入同形的 `{ access_token }`，cookie 寫法比照 /api/auth/login
export async function POST(req: NextRequest) {
    const body = await req.json();

    const response = await backendFetch('POST', '/admin/auth/passkeys/login/finish', { json: body, forwardIp: true });

    if (!response.ok) {
        // 410 = 挑戰過期（登入頁重拿一輪）；401 = 驗證不過 / 憑證不存在
        const { error, status } = await loginFailure(response, 'Passkey 驗證失敗');
        return NextResponse.json({ error }, { status });
    }

    setAdminSessionCookie(await cookies(), (await response.json()) as AdminTokens);
    return NextResponse.json({ ok: true });
}
