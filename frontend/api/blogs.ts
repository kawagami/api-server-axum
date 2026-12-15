import "server-only";

import { adminApi, path, publicApi } from "@/libs/backend";
import type { AdminBlogPaginatedResponse, Blog, BlogInput, BlogPaginatedResponse, TagCounts } from "@/types";

interface GetBlogsParams {
    page?: number;
    per_page?: number;
    tag?: string | null;
    author?: string | null;
    /** 關鍵字搜尋（比對文章內容） */
    q?: string | null;
    /** 排序：oldest = 舊到新；其餘 = 新到舊 */
    sort?: string | null;
    /** 標題／摘要／封面用哪個語系的翻譯，沒有翻譯的文章回原文（不影響篩選） */
    locale?: string;
}

// blog 內容近乎靜態：用 Next Data Cache + tag 失效取代 no-store
// （layout 讀 cookies() 強制動態渲染，故只能靠 fetch data cache，無法 SSG）
// 寫入時 blogs.actions.ts 會 updateTag('blogs')，故快取期間不會看到舊資料
// ⚠️ 寫入路徑一律用 updateTag，不用 revalidateTag(tag, 'max')：
//    revalidateTag 帶了非 expire:0 的 profile 時，Next 刻意不設 pathWasRevalidated
//    （避免 server action 讀到自己的寫入），連帶**不會失效瀏覽器的 Router Cache**，
//    結果存檔後再點編輯會拿到 client 端快取的舊 RSC payload，非 hard reload 不會更新。
export async function getBlogs({ page = 1, per_page = 10, tag, author, q, sort, locale }: GetBlogsParams = {}): Promise<BlogPaginatedResponse> {
    return publicApi.get("/blogs", {
        query: { page, per_page, tag, author, q, sort, locale },
        next: { revalidate: 60, tags: ['blogs'] },
    });
}

export interface GetAdminBlogsParams {
    page?: number;
    per_page?: number;
    tag?: string | null;
    /** 關鍵字搜尋（比對文章內容） */
    q?: string | null;
    /** 排序：oldest = 建立時間舊到新；updated = 更新時間新到舊；其餘 = 建立時間新到舊 */
    sort?: string | null;
}

// 後台管理列表：一般 admin 只拿自己的文章、super_admin 全拿（走 adminApi 認證，不快取跨使用者）。
// 回的列不含 markdown（見 AdminBlogListItem）；擁有者由 session 決定，不吃 author 參數。
export async function getAdminBlogs({ page = 1, per_page = 50, tag, q, sort }: GetAdminBlogsParams = {}): Promise<AdminBlogPaginatedResponse> {
    return adminApi.get("/admin/blogs", { query: { page, per_page, tag, q, sort } });
}

/** 不給 `locale` = 原文（後台編輯用）；給了但沒有該語系的翻譯，後端也回原文 */
export async function getBlog(id: string, locale?: string): Promise<Blog> {
    return publicApi.get(path`/blogs/${id}`, { query: { locale }, next: { revalidate: 300, tags: ['blogs', `blog:${id}`] } });
}

export async function getBlogTags(): Promise<string[]> {
    return publicApi.get("/blogs/tags", { next: { tags: ['blogs'] } });
}

// 公開列表側欄用：每個 tag 附文章數。author＝作者頁，只算該作者的文章
export async function getBlogTagCounts(author?: string | null): Promise<TagCounts> {
    return publicApi.get("/blogs/tags/counts", { query: { author }, next: { tags: ['blogs'] } });
}

// 寫入：快取失效（updateTag）與 ActionResult 包裝在 blogs.actions.ts

export async function putBlog(id: string, blog: BlogInput): Promise<void> {
    await adminApi.send("PUT", path`/admin/blogs/${id}`, { json: blog });
}

export async function deleteBlog(id: string): Promise<void> {
    await adminApi.send("DELETE", path`/admin/blogs/${id}`);
}

/** 全站改名/合併 tag（一般 admin 只影響自己的文章，super_admin 全站）。回受影響文章數 */
export async function renameBlogTag(from: string, to: string): Promise<number> {
    const { affected } = await adminApi.patch<{ affected: number }>("/admin/blogs/tags", { json: { from, to } });
    return affected;
}

/** 全站移除某 tag。回受影響文章數 */
export async function deleteBlogTag(tag: string): Promise<number> {
    const { affected } = await adminApi.delete<{ affected: number }>("/admin/blogs/tags", { query: { tag } });
    return affected;
}
