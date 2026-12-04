import Image from "next/image";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import ShowClientTime from "@/components/blogs/show-client-time";
import type { BlogCover } from "@/types";

interface Props {
    id: string;
    toc: string;
    excerpt: string;
    tags: string[];
    created_at: string;
    updated_at: string;
    /** 給了才顯示作者列（BlogList 只在同一頁有兩位以上作者時給） */
    author_name?: string | null;
    cover?: BlogCover | null;
}

/** 台北時間的日期（yyyy-mm-dd），只拿來判斷「是不是同一天」，不顯示 */
const taipeiDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
function sameTaipeiDay(a: string, b: string): boolean {
    const da = new Date(a);
    const db = new Date(b);
    if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return true;
    return taipeiDay.format(da) === taipeiDay.format(db);
}

export default function BlogListCard({ id, toc, excerpt, tags, created_at, updated_at, author_name, cover }: Props) {
    const t = useTranslations("BlogListCard");

    // 卡片只顯示到日；更新日與建立日不同天才另外標（同一天內的修改不是讀者在意的資訊）
    const showUpdated = !!updated_at && !!created_at && !sameTaipeiDay(created_at, updated_at);

    return (
        // 外層容器：文章本體與作者是兩個獨立 Link（anchor 不可巢狀），故不整張包 Link
        <div className="bg-white dark:bg-neutral-800 shadow-md rounded-xl hover:shadow-lg hover:scale-[1.01] transition-all duration-300 m-4">
            <Link href={`/blogs/${id}`} className="flex gap-4 p-5 pb-3">
                <div className="min-w-0 flex-1">
                    <h2 className="text-lg font-semibold text-neutral-800 dark:text-neutral-100 mb-2 line-clamp-2">
                        {toc || `Blog Post #${id}`}
                    </h2>
                    {excerpt && (
                        <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-3 line-clamp-2 leading-relaxed">
                            {excerpt}
                        </p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-2 text-xs text-neutral-500 dark:text-neutral-400">
                        {created_at && <ShowClientTime datetimeString={created_at} variant="date" className="" />}
                        {showUpdated && (
                            <span>
                                {t("updated")} <ShowClientTime datetimeString={updated_at} variant="date" className="" />
                            </span>
                        )}
                        {tags.map((tag) => (
                            <span
                                key={tag}
                                className="bg-primary-100 dark:bg-primary-900 text-primary-600 dark:text-primary-300 font-semibold px-2.5 py-0.5 rounded-sm"
                            >
                                {tag}
                            </span>
                        ))}
                    </div>
                </div>
                {cover && (
                    // 裝飾用縮圖：標題就在旁邊，alt 留空免得螢幕閱讀器重複念
                    <Image
                        src={cover.url}
                        alt=""
                        width={cover.width}
                        height={cover.height}
                        sizes="112px"
                        placeholder={cover.blur_data_url ? "blur" : "empty"}
                        blurDataURL={cover.blur_data_url ?? undefined}
                        // objectFit 要寫在 style：模糊底圖看 style.objectFit 決定裁切，只寫 class 會被拉伸
                        style={{ objectFit: "cover" }}
                        className="size-20 sm:size-28 shrink-0 self-center rounded-lg"
                    />
                )}
            </Link>
            {author_name && (
                <div className="px-5 pb-1.5 text-xs">
                    <span className="text-neutral-500 dark:text-neutral-400">{t("author")}: </span>
                    <Link
                        href={`/blogs/author/${encodeURIComponent(author_name)}`}
                        className="inline-block py-1.5 text-primary-600 dark:text-primary-300 hover:underline"
                    >
                        {author_name}
                    </Link>
                </div>
            )}
        </div>
    );
}
