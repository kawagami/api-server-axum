import * as blogs from "@/api/blogs";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { AdminBlogPaginatedResponse, BlogInput, BlogTag } from "@/types";

// 元件呼叫的文章操作。寫入回 ActionResult：後端 403（不是自己的文章）、422 的原因要顯示給使用者

export async function getAdminBlogs(params?: blogs.GetAdminBlogsParams): Promise<AdminBlogPaginatedResponse> {
    return blogs.getAdminBlogs(params);
}

export async function putBlog(id: string, blog: BlogInput): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.putBlog(id, blog);
    });
}

export async function setBlogHidden(id: string, hidden: boolean): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.setBlogHidden(id, hidden);
    });
}

export async function deleteBlog(id: string): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.deleteBlog(id);
    });
}

export async function updateBlogTag(slug: string, tag: BlogTag): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.updateBlogTag(slug, tag);
    });
}

export async function mergeBlogTag(slug: string, into: string): Promise<ActionResult<number>> {
    return runAction(async () => {
        const affected = await blogs.mergeBlogTag(slug, into);
        return affected;
    });
}

export async function deleteBlogTag(slug: string): Promise<ActionResult<number>> {
    return runAction(async () => {
        const affected = await blogs.deleteBlogTag(slug);
        return affected;
    });
}
