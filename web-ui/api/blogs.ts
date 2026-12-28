import { adminApi, path, publicApi } from "@/libs/backend";
import type { AdminBlogPaginatedResponse, Blog, BlogInput, BlogPaginatedResponse, BlogTag, TagCount, TagCounts } from "@/types";

interface GetBlogsParams {
    page?: number;
    per_page?: number;
    /** 標籤代號 */
    tag?: string | null;
    author?: string | null;
    /** 關鍵字搜尋（比對內文與標籤名稱，任一語系） */
    q?: string | null;
    /** 排序：oldest = 舊到新；其餘 = 新到舊 */
    sort?: string | null;
    /** 標題／摘要／封面用哪個語系的翻譯，沒有翻譯的文章回原文（不影響篩選） */
    locale?: string;
}

export async function getBlogs({ page = 1, per_page = 10, tag, author, q, sort, locale }: GetBlogsParams = {}): Promise<BlogPaginatedResponse> {
    return publicApi.get("/blogs", {
        query: { page, per_page, tag, author, q, sort, locale },
    });
}

export interface GetAdminBlogsParams {
    page?: number;
    per_page?: number;
    /** 標籤代號 */
    tag?: string | null;
    /** 關鍵字搜尋（比對內文與標籤名稱，任一語系） */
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
    return publicApi.get(path`/blogs/${id}`, { query: { locale } });
}

/** 後台編輯用的單篇（原文）：隱藏的也拿得到；不是自己的文章回 404（super_admin 例外）。不快取 */
export async function getAdminBlog(id: string): Promise<Blog> {
    return adminApi.get(path`/admin/blogs/${id}`);
}

/** 全部標籤與各語系名稱（含沒有文章在用的）。文章回應的 tags 只有代號，名稱從這裡查 */
export async function getBlogTags(): Promise<BlogTag[]> {
    return publicApi.get("/blogs/tags");
}

/** 後台用：全站各標籤篇數，**含隱藏的文章**（公開的篇數不含，拿來判斷標籤有沒有在用會看走眼） */
export async function getAdminBlogTagCounts(): Promise<TagCount[]> {
    return adminApi.get("/admin/blogs/tag-counts");
}

// 寫入：ActionResult 包裝在 blogs.actions.ts；文章快取由 web-server 轉送寫入時順手清掉（src/admin.rs）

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
