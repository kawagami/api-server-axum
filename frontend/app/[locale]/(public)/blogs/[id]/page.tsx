import { cache } from "react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { getBlog, getBlogTags } from "@/api/blogs";
import { apiErrorStatus } from "@/libs/api-error";
import BlogArticle from "@/components/blogs/blog-article";
import CommentSection from "./comment-section";
import { extractExcerpt, firstImageUrl } from "@/libs/blog-markdown";
import { DEFAULT_OG_IMAGES, localeAlternates } from "@/libs/seo";
import { nameTags } from "@/libs/blog-tags";

/**
 * 找不到的文章回 `null` 而不是丟例外 —— 網址列的 id 是使用者可以亂打的，而後端對
 * 非 UUID 的 id 回 **400**（不是 404）。不接的話 `publicApi` 會把它丟成未處理例外，
 * 訪客拿到的是 500 錯誤頁而不是 404 頁（`notFound()` 在這層仍是 soft 404 ——
 * HTTP 200 + 404 內容，見 frontend CLAUDE.md，但至少不是錯誤頁）。
 * 其餘狀態（後端掛掉的 5xx、逾時）照樣丟，那是真的該亮紅燈。
 */
const fetchBlog = cache(async (id: string, locale: string) => {
    try {
        return await getBlog(id, locale);
    } catch (e) {
        const status = apiErrorStatus(e);
        if (status === 400 || status === 404) return null;
        throw e;
    }
});

type Params = Promise<{ id: string; locale: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
    const { id, locale } = await params;
    const blog = await fetchBlog(id, locale);
    // 404 的 metadata 不重要，但 generateMetadata 先於頁面執行，這裡不擋就會 crash
    if (!blog) return { title: "404" };
    const title = blog.title ?? (await getTranslations({ locale, namespace: "BlogArticle" }))("untitled");
    const description = extractExcerpt(blog.markdown);
    const image = firstImageUrl(blog.markdown);
    const alternates = localeAlternates(locale, `/blogs/${id}`, blog.locales);

    return {
        // 站名由 app/layout.tsx 的 title.template 補上，這裡不要再加（會變成「標題 | Kawa's Blog｜Kawa's Homes」）
        title,
        description,
        alternates,
        openGraph: {
            type: "article",
            title,
            description,
            url: alternates.canonical,
            images: image ? [image] : DEFAULT_OG_IMAGES,
            publishedTime: blog.created_at,
            modifiedTime: blog.updated_at,
        },
        twitter: {
            card: "summary_large_image",
            title,
            description,
            images: image ? [image] : DEFAULT_OG_IMAGES,
        },
    };
}

export default async function BlogPage({ params }: { params: Params }) {
    const { id, locale } = await params;
    const blog = await fetchBlog(id, locale);
    if (!blog) notFound();
    const t = await getTranslations({ locale, namespace: "BlogArticle" });
    // 標籤名稱抓不到不該讓整篇文章開不了，退回顯示代號
    const allTags = await getBlogTags().catch(() => []);
    // 訪客(無 access_token)也能留言,登入會員留言則綁身分;此處僅判斷是否顯示訪客名欄
    const isMember = !!(await cookies()).get("access_token")?.value;

    const jsonLd = {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: blog.title ?? t("untitled"),
        description: extractExcerpt(blog.markdown),
        datePublished: blog.created_at,
        dateModified: blog.updated_at,
        inLanguage: blog.locale,
        keywords: nameTags(blog.tags, allTags, blog.locale ?? locale).map((tag) => tag.name).join(", "),
        author: { "@type": "Person", name: "Kawa" },
    };

    return (
        <>
            {/*
                `<` 必須 escape：JSON.stringify 不會處理它，而 headline / description /
                keywords 三者都來自 PUT /admin/blogs/:id 的 body（title 是 markdown 標題原文，
                markdown 經 markdownToPlainText 也不去角括號）。作者塞一個 `</script>`
                就能跳出這個元素、在公開文章頁執行任意 script。
                JSON 字串裡 `<` 與 `<` 等價，schema.org 解析不受影響。
            */}
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
            />
            <BlogArticle
                markdown={blog.markdown}
                images={blog.images}
                createdAt={blog.created_at}
                updatedAt={blog.updated_at}
                tags={nameTags(blog.tags, allTags, locale)}
                prev={blog.prev}
                next={blog.next}
                contentLocale={blog.locale}
                comments={<CommentSection blogId={id} isMember={isMember} />}
            />
        </>
    );
}
