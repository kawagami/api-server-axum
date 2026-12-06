"use server";

import { cookies } from "next/headers";
import { fetchApi } from "@/libs/fetchApi";
import { clientIpHeaders } from "@/libs/client-ip";
import adminRequest from "@/libs/adminRequest";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { BlogComment, NewBlogComment, BlogCommentListResponse, AdminBlogCommentListResponse } from "@/types";

// 公開端:單篇 blog 留言列表(舊到新,不需登入)
export async function getBlogComments(
    blogId: string,
    page = 1,
    per_page = 50,
): Promise<BlogCommentListResponse> {
    // fetchApi 已在 !res.ok 時 throw,拿到值就一定是完整 envelope,不需 fallback
    return fetchApi<BlogCommentListResponse>(
        `${process.env.API_URL}/blogs/${blogId}/comments?page=${page}&per_page=${per_page}`,
        { cache: "no-store" },
    );
}

// 公開端:提交留言。有 access_token cookie 就帶上(後端 optional-auth 綁 member_id),否則為訪客。
// client 直接呼叫 → 走 runAction 回傳 ActionResult:丟錯的話 production 會抹掉 status,
// 以前 client 比對 `msg.includes("429")` 在 production 永遠不成立,限流/格式錯誤都只顯示「送出失敗」
export async function postBlogComment(blogId: string, input: NewBlogComment): Promise<ActionResult<BlogComment>> {
    const token = (await cookies()).get("access_token")?.value;
    return runAction(async () => fetchApi<BlogComment>(`${process.env.API_URL}/blogs/${blogId}/comments`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(await clientIpHeaders()),
            ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(input),
        cache: "no-store",
    }));
}

// 後台:全站留言分頁列表(需 comment:read)
export async function getAllBlogComments(
    page = 1,
    per_page = 50,
): Promise<AdminBlogCommentListResponse> {
    const res = await adminRequest<AdminBlogCommentListResponse>({
        url: `${process.env.API_URL}/admin/blog_comments?page=${page}&per_page=${per_page}`,
    });
    return res ?? { data: [], total: 0 };
}

// 後台:刪除留言(需 comment:delete)
export async function deleteBlogComment(id: number): Promise<void> {
    await adminRequest<null>({
        url: `${process.env.API_URL}/admin/blog_comments/${id}`,
        method: "DELETE",
    });
}
