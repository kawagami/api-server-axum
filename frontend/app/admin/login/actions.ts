"use server";

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';

export async function clearSession(): Promise<never> {
    const cookieStore = await cookies();
    cookieStore.delete("session");
    cookieStore.delete("access_token");
    cookieStore.delete("refresh_token");
    redirect('/admin/login');
}
