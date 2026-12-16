'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { getLocale } from 'next-intl/server'

export async function logout(): Promise<never> {
    const cookieStore = await cookies()
    cookieStore.delete('access_token')
    cookieStore.delete('refresh_token')
    // 帶語系前綴：導去裸 `/login` 時畫面語系雖對（intl middleware 內部 rewrite），網址列卻停在 /login
    redirect(`/${await getLocale()}/login`)
}
