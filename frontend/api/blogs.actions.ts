"use server";

import { updateTag } from "next/cache";
import * as blogs from "@/api/blogs";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { AdminBlogPaginatedResponse, BlogInput, BlogTag } from "@/types";

// client 端呼叫的文章操作。寫入回 ActionResult —— 後端 403（不是自己的文章）、422 的原因要帶過
// Server Action 邊界，throw 的話 production 會被剝掉（見 libs/api-error.ts）。
// ⚠️ 寫入一律 updateTag，不用 revalidateTag(tag, 'max')：後者不會失效瀏覽器的 Router Cache，
//    存檔後再點編輯會拿到 client 端快取的舊 RSC payload（理由見 api/blogs.ts 的 getBlogs 註解）。

export async function getAdminBlogs(params?: blogs.GetAdminBlogsParams): Promise<AdminBlogPaginatedResponse> {
    return blogs.getAdminBlogs(params);
}

export async function putBlog(id: string, blog: BlogInput): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.putBlog(id, blog);
        updateTag('blogs');
        updateTag(`blog:${id}`);
    });
}

export async function setBlogHidden(id: string, hidden: boolean): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.setBlogHidden(id, hidden);
        updateTag('blogs');
        updateTag(`blog:${id}`);
    });
}

export async function deleteBlog(id: string): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.deleteBlog(id);
        updateTag('blogs');
        updateTag(`blog:${id}`);
    });
}

export async function updateBlogTag(slug: string, tag: BlogTag): Promise<ActionResult> {
    return runAction(async () => {
        await blogs.updateBlogTag(slug, tag);
        updateTag('blogs');
    });
}

export async function mergeBlogTag(slug: string, into: string): Promise<ActionResult<number>> {
    return runAction(async () => {
        const affected = await blogs.mergeBlogTag(slug, into);
        updateTag('blogs');
        return affected;
    });
}

export async function deleteBlogTag(slug: string): Promise<ActionResult<number>> {
    return runAction(async () => {
        const affected = await blogs.deleteBlogTag(slug);
        updateTag('blogs');
        return affected;
    });
}
