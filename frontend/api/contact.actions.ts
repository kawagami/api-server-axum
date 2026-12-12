"use server";

import * as contact from "@/api/contact";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { ContactMessage, PaginatedResponse } from "@/types";

// 訪客留言的送出走 app/[locale]/(public)/contact/actions.ts（useActionState 表單，錯誤在 server 端就轉成 messageKey）

export async function getContactMessages(page?: number, per_page?: number): Promise<PaginatedResponse<ContactMessage>> {
    return contact.getContactMessages(page, per_page);
}

export async function deleteContactMessages(ids: number[]): Promise<ActionResult<number[]>> {
    return runAction(() => contact.deleteContactMessages(ids));
}
