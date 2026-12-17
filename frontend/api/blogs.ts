import "server-only";

import { adminApi, path, publicApi } from "@/libs/backend";
import type { AdminBlogPaginatedResponse, Blog, BlogInput, BlogPaginatedResponse, BlogTag, TagCount, TagCounts } from "@/types";

interface GetBlogsParams {
    page?: number;
    per_page?: number;
    /** 標籤代號 */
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
    /** 標籤代號 */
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

/** 公開的單篇。給了 `locale` 但沒有該語系的翻譯，後端回原文。
 *  隱藏的文章是 404 —— **後台編輯要用 `getAdminBlog`**，不然會開出空白編輯器，一存檔就蓋掉原文 */
export async function getBlog(id: string, locale?: string): Promise<Blog> {
    return publicApi.get(path`/blogs/${id}`, { query: { locale }, next: { revalidate: 300, tags: ['blogs', `blog:${id}`] } });
}

/** 後台編輯用的單篇（原文）：隱藏的也拿得到；不是自己的文章回 404（super_admin 例外）。不快取 */
export async function getAdminBlog(id: string): Promise<Blog> {
    return adminApi.get(path`/admin/blogs/${id}`);
}

/** 全部標籤與各語系名稱（含沒有文章在用的）。文章回應的 tags 只有代號，名稱從這裡查。
 *  刻意不給 revalidate（＝每個請求都問後端，同一請求內會去重）：發文 CLI 直接打後端、不會觸發 updateTag，
 *  有快取的話新標籤會先以代號顯示給下一位訪客 */
export async function getBlogTags(): Promise<BlogTag[]> {
    return publicApi.get("/blogs/tags", { next: { tags: ['blogs'] } });
}

// 公開列表側欄用：每個 tag 附文章數。author＝作者頁，只算該作者的文章
export async function getBlogTagCounts(author?: string | null): Promise<TagCounts> {
    return publicApi.get("/blogs/tags/counts", { query: { author }, next: { tags: ['blogs'] } });
}

/** 後台用：全站各標籤篇數，**含隱藏的文章**（公開的篇數不含，拿來判斷標籤有沒有在用會看走眼） */
export async function getAdminBlogTagCounts(): Promise<TagCount[]> {
    return adminApi.get("/admin/blogs/tag-counts");
}

// 寫入：快取失效（updateTag）與 ActionResult 包裝在 blogs.actions.ts

export async function putBlog(id: string, blog: BlogInput): Promise<void> {
    await adminApi.send("PUT", path`/admin/blogs/${id}`, { json: blog });
}

/** 隱藏 / 重新公開。不動內容、留言與更新時間 */
export async function setBlogHidden(id: string, hidden: boolean): Promise<void> {
    await adminApi.send("PUT", path`/admin/blogs/${id}/visibility`, { json: { hidden } });
}

export async function deleteBlog(id: string): Promise<void> {
    await adminApi.send("DELETE", path`/admin/blogs/${id}`);
}

// 標籤是全站共用的：以下三支後端只讓 super_admin 做

/** 改代號與各語系名稱（整組取代） */
export async function updateBlogTag(slug: string, tag: BlogTag): Promise<void> {
    await adminApi.send("PUT", path`/admin/blogs/tags/${slug}`, { json: tag });
}

/** 把標籤併進另一個。回受影響文章數 */
export async function mergeBlogTag(slug: string, into: string): Promise<number> {
    const { affected } = await adminApi.post<{ affected: number }>(path`/admin/blogs/tags/${slug}/merge`, { json: { into } });
    return affected;
}

/** 刪除標籤（從所有文章移除）。回受影響文章數 */
export async function deleteBlogTag(slug: string): Promise<number> {
    const { affected } = await adminApi.delete<{ affected: number }>(path`/admin/blogs/tags/${slug}`);
    return affected;
}
