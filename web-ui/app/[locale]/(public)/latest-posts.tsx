import Image from "@/runtime/image";
import { getLocale, getTranslations } from "@/i18n/messages";
import { ArrowRight, Images } from "lucide-react";
import { Link } from "@/i18n/navigation";
import ShowClientTime from "@/components/blogs/show-client-time";
import { getBlogs, getBlogTags } from "@/api/blogs";
import { nameTags } from "@/libs/blog-tags";

// 抓 4 篇：手機與桌機（3 欄）只顯示 3 篇，平板兩欄才顯示第 4 篇 —— 3 篇排兩欄會剩一張孤兒
const LIMIT = 4;
const DEFAULT_SHOWN = 3;

// 首頁「最新文章」：純展示，抓最新幾篇。
// 後端掛掉不能讓首頁跟著 500，故 catch 後回空陣列；沒文章就整段不渲染。
export default async function LatestPosts() {
    const locale = await getLocale();
    const [t, blogs, allTags] = await Promise.all([
        getTranslations("Home"),
        getBlogs({ page: 1, per_page: LIMIT, locale })
            .then((res) => res.data)
            .catch(() => []),
        getBlogTags().catch(() => []),
    ]);

    if (blogs.length === 0) return null;

    return (
        <section className="flex flex-col gap-4">
            <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-xl font-semibold text-neutral-800 dark:text-neutral-100">
                    {t("latest.title")}
                </h2>
                <Link
                    href="/blogs"
                    className="group inline-flex items-center gap-1 text-sm text-primary-700 dark:text-primary-300 hover:underline underline-offset-4"
                >
                    {t("latest.viewAll")}
                    <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </Link>
            </div>

            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {blogs.map((blog, i) => {
                    const title = blog.title ?? t("latest.untitled");
                    return (
                        <li key={blog.id} className={i < DEFAULT_SHOWN ? "flex" : "hidden sm:flex lg:hidden"}>
                            <Link
                                href={`/blogs/${blog.id}`}
                                className="group flex w-full flex-col gap-2 rounded-xl bg-white dark:bg-neutral-800 p-5 shadow-md hover:shadow-lg transition-shadow duration-300"
                            >
                                <div className="flex items-start gap-3">
                                    <div className="flex min-w-0 flex-1 flex-col gap-2">
                                        <h3 className="line-clamp-2 font-semibold text-neutral-800 dark:text-neutral-100 group-hover:text-primary-700 dark:group-hover:text-primary-300 transition-colors">
                                            {title}
                                        </h3>
                                        {blog.excerpt ? (
                                            <p className="line-clamp-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">
                                                {blog.excerpt}
                                            </p>
                                        ) : (blog.image_count ?? 0) > 0 ? (
                                            // 相簿文沒有摘要（後端只取文字），改顯示照片張數，同 /blogs 列表卡
                                            <p className="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400">
                                                <Images size={15} aria-hidden="true" className="shrink-0" />
                                                {t("latest.photos", { count: blog.image_count })}
                                            </p>
                                        ) : null}
                                    </div>
                                    {blog.cover && (
                                        // 同 /blogs 列表卡（BlogListCard）：標題旁的方形縮圖，不放卡片頂端大圖 ——
                                        // 有的文章沒有封面，頂端大圖會讓同一列卡片標題高低不齊。裝飾用，alt 留空
                                        <Image
                                            src={blog.cover.url}
                                            alt=""
                                            width={blog.cover.width}
                                            height={blog.cover.height}
                                            sizes="72px"
                                            placeholder={blog.cover.blur_data_url ? "blur" : "empty"}
                                            blurDataURL={blog.cover.blur_data_url ?? undefined}
                                            // objectFit 要寫在 style：模糊底圖看 style.objectFit 決定裁切
                                            style={{ objectFit: "cover" }}
                                            className="size-18 shrink-0 rounded-lg"
                                        />
                                    )}
                                </div>
                                <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
                                    {blog.created_at && (
                                        <ShowClientTime
                                            datetimeString={blog.created_at}
                                            variant="date"
                                            className="text-xs text-neutral-500 dark:text-neutral-400"
                                        />
                                    )}
                                    {nameTags((blog.tags ?? []).slice(0, 2), allTags, locale).map(({ slug, name }) => (
                                        <span
                                            key={slug}
                                            className="rounded-sm bg-primary-100 dark:bg-primary-900 px-2 py-0.5 text-xs font-semibold text-primary-700 dark:text-primary-300"
                                        >
                                            {name}
                                        </span>
                                    ))}
                                </div>
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
