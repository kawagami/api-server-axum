import * as comments from "@/api/blog-comments";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { AdminBlogCommentListResponse, BlogComment, BlogCommentListResponse, NewBlogComment } from "@/types";

export async function getBlogComments(blogId: string, page?: number, per_page?: number): Promise<BlogCommentListResponse> {
    return comments.getBlogComments(blogId, page, per_page);
}

// 回 ActionResult 帶 status：呼叫端依它分辨限流（429）與格式錯誤，不必比對訊息文字
export async function postBlogComment(blogId: string, input: NewBlogComment): Promise<ActionResult<BlogComment>> {
    return runAction(() => comments.postBlogComment(blogId, input));
}

export async function getAllBlogComments(page?: number, per_page?: number): Promise<AdminBlogCommentListResponse> {
    return comments.getAllBlogComments(page, per_page);
}

export async function deleteBlogComment(id: number): Promise<ActionResult> {
    return runAction(() => comments.deleteBlogComment(id));
}
