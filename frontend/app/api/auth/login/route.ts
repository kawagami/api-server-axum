import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { backendFetch } from '@/libs/backend';
import { loginFailure, setAdminSessionCookie, type AdminTokens } from '@/libs/admin-session';

export async function POST(req: NextRequest) {
    const body = await req.json();

    const response = await backendFetch('POST', '/admin/auth', { json: body, forwardIp: true });

    if (!response.ok) {
        const { error, status } = await loginFailure(response, '帳號或密碼錯誤');
        return NextResponse.json({ error }, { status });
    }

    setAdminSessionCookie(await cookies(), (await response.json()) as AdminTokens);
    return NextResponse.json({ ok: true });
}
