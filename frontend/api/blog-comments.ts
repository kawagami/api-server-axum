"use server";

import { cookies } from "next/headers";
import { adminApi, path, publicApi } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import { MEMBER_ACCESS_COOKIE } from "@/libs/member-session";
import type { BlogComment, NewBlogComment, BlogCommentListResponse, AdminBlogCommentListResponse } from "@/types";

// 公開端:單篇 blog 留言列表(舊到新,不需登入)
export async function getBlogComments(
    blogId: string,
    page = 1,
    per_page = 50,
): Promise<BlogCommentListResponse> {
    return publicApi.get(path`/blogs/${blogId}/comments`, { query: { page, per_page }, cache: "no-store" });
}

// 公開端:提交留言。有 access_token cookie 就帶上(後端 optional-auth 綁 member_id),否則為訪客。
// 不用 memberApi:訪客也能留言,token 失效時該照訪客送出,而不是被導去登入頁。
// client 直接呼叫 → 走 runAction 回傳 ActionResult:丟錯的話 production 會抹掉 status,
// 以前 client 比對 `msg.includes("429")` 在 production 永遠不成立,限流/格式錯誤都只顯示「送出失敗」
export async function postBlogComment(blogId: string, input: NewBlogComment): Promise<ActionResult<BlogComment>> {
    const token = (await cookies()).get(MEMBER_ACCESS_COOKIE)?.value;
    return runAction(() => publicApi.post<BlogComment>(path`/blogs/${blogId}/comments`, {
        json: input,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: "no-store",
    }));
}

// 後台:全站留言分頁列表(需 comment:read)
export async function getAllBlogComments(
    page = 1,
    per_page = 50,
): Promise<AdminBlogCommentListResponse> {
    return adminApi.get("/admin/blog_comments", { query: { page, per_page } });
}

// 後台:刪除留言(需 comment:delete)。client 直接呼叫 → 回 ActionResult
export async function deleteBlogComment(id: number): Promise<ActionResult> {
    return runAction(() => adminApi.send("DELETE", path`/admin/blog_comments/${id}`));
}
