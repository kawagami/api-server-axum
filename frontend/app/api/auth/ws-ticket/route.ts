import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { backendFetch } from '@/libs/backend';
import { ADMIN_SESSION_COOKIE } from '@/libs/admin-session';

// 用 httpOnly session cookie 向後端換 30 秒一次性 WS 連線票，
// admin token 不出現在 client 端 JS 與 WS URL
export async function POST() {
    const cookieStore = await cookies();
    const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
    if (!token) return NextResponse.json({ error: 'Missing session' }, { status: 401 });

    const response = await backendFetch('POST', '/ws/ticket', { token });

    // 沒有 ws:read 的管理員：照舊匿名連線即可，回 200 + null 而不是轉發 403 ——
    // 每次整頁載入都會換票，轉發 403 等於每頁在 console 留一筆紅字（2026-12-11 巡檢）
    if (response.status === 403) {
        return NextResponse.json({ ticket: null });
    }

    if (!response.ok) {
        return NextResponse.json({ error: 'Ticket failed' }, { status: response.status });
    }

    const data = await response.json();
    return NextResponse.json(data);
}
