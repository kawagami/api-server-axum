import { getAdminBlog, getBlogTags } from "@/api/blogs";
import { getPublicSettings } from "@/api/settings";
import BlogComponent from "@/components/blogs/blog-component";
import HiddenBadge from "@/components/blogs/hidden-badge";
import PageHeader from "@/components/admin/page-header";
import { resolveImageCompressConfig } from "@/libs/image-config";
import type { EditableBlog } from "@/components/blogs/useBlogDraft";
import { notFound } from "@/runtime/interrupt";
import { apiErrorStatus } from "@/libs/api-error";
import { nameTags } from "@/libs/blog-tags";
import type { Metadata } from "@/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const metadata: Metadata = {
    title: "編輯文章",
    description: "Markdown 編輯與預覽",
};

export default async function BlogPage({ params, searchParams }: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ new?: string | string[] }>;
}) {
    const id = (await params).id;
    const isNew = (await searchParams).new === "1";
    // 新增與編輯共用此頁（新文章的 id 是前端產的 UUID，網址帶 `?new=1`）；非 UUID 存不進去，帶了 new 也不開編輯器
    if (!UUID.test(id)) notFound();
    const [blogResult, allTags, publicSettings] = await Promise.all([
        // 不能用公開的 getBlog：隱藏的文章在那邊是 404
        getAdminBlog(id).catch((e: unknown): EditableBlog => {
            if (apiErrorStatus(e) !== 404) throw e;
            // 不存在或不是自己的文章：開空白編輯器會讓人以為內容不見了
            if (!isNew) notFound();
            return { markdown: '', tags: [] };
        }),
        getBlogTags(),
        getPublicSettings(),
    ]);

    // 編輯器裡標籤一律用中文名稱（存檔時後端用名稱找標籤，沒有的會建立），不露出代號
    const names = (slugs: string[]) => nameTags(slugs, allTags, "zh-TW").map((tag) => tag.name);
    const blog = { ...blogResult, tags: names(blogResult.tags) };

    // 標題不帶 description：編輯器在 lg 以上是滿版固定高（blog-component 的 100svh-224px），
    // 多一行說明就要再改那個公式與 loading.tsx，得不償失
    return (
        <div className="flex flex-col gap-4">
            <PageHeader title={blog.hidden ? <>編輯文章 <HiddenBadge /></> : "編輯文章"} />
            <BlogComponent id={id} blog={blog} allTags={names(allTags.map((tag) => tag.slug))} compressConfig={resolveImageCompressConfig(publicSettings)} />
        </div>
    );
}
