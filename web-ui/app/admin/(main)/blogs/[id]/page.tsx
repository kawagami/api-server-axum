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

export default async function BlogPage({ params }: { params: Promise<{ id: string }> }) {
    const id = (await params).id;
    // 新增與編輯共用此頁（新文章的 id 是前端產的 UUID）；非 UUID 後端也回 404，不先擋會被下面當成新文章、開出空白編輯器
    if (!UUID.test(id)) notFound();
    const [blogResult, allTags, publicSettings] = await Promise.all([
        // 不能用公開的 getBlog：隱藏的文章在那邊是 404，會掉進下面的「新文章」而開出空白編輯器
        getAdminBlog(id).catch((e: unknown): EditableBlog => {
            if (apiErrorStatus(e) === 404) return { markdown: '', tags: [] };
            throw e;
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
