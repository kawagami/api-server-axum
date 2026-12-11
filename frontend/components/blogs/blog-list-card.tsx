import Image from "next/image";
import { Link } from "@/i18n/navigation";
import { useTranslations } from "next-intl";
import { Images } from "lucide-react";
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
    /** 內文圖片數；摘要為空（只有圖片的相簿文）時改顯示「N 張照片」 */
    image_count?: number;
}

/** 台北時間的日期（yyyy-mm-dd），只拿來判斷「是不是同一天」，不顯示 */
const taipeiDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
function sameTaipeiDay(a: string, b: string): boolean {
    const da = new Date(a);
    const db = new Date(b);
    if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return true;
    return taipeiDay.format(da) === taipeiDay.format(db);
}

export default function BlogListCard({ id, toc, excerpt, tags, created_at, updated_at, author_name, cover, image_count = 0 }: Props) {
    const t = useTranslations("BlogListCard");

    // 卡片只顯示到日；更新日與建立日不同天才另外標（同一天內的修改不是讀者在意的資訊）
    const showUpdated = !!updated_at && !!created_at && !sameTaipeiDay(created_at, updated_at);

    return (
        // 整張卡可點：標題連結的 ::after 撐滿卡片（stretched link）。作者是另一個連結（anchor 不可巢狀），
        // 疊在上層（relative z-10）才點得到 —— 以前作者只能放在 Link 外面另起一行，卡片底部多出一大塊空白（2026-12-11 巡檢）
        // 卡片間距由 BlogList 的 gap 給：以前自帶 m-4，卡片比上面的搜尋框左右各窄 16px、對不齊
        <article className="relative flex gap-4 p-5 bg-white dark:bg-neutral-800 shadow-md rounded-xl hover:shadow-lg hover:scale-[1.01] transition-all duration-300 has-[.card-link:focus-visible]:ring-2 has-[.card-link:focus-visible]:ring-primary-500">
            <div className="min-w-0 flex-1">
                <h2 className="text-lg font-semibold text-neutral-800 dark:text-neutral-100 mb-2 line-clamp-2">
                    <Link
                        href={`/blogs/${id}`}
                        className="card-link focus-visible:outline-none after:absolute after:inset-0 after:rounded-xl"
                    >
                        {toc || `Blog Post #${id}`}
                    </Link>
                </h2>
                {excerpt ? (
                    <p className="text-sm text-neutral-600 dark:text-neutral-400 mb-3 line-clamp-2 leading-relaxed">
                        {excerpt}
                    </p>
                ) : image_count > 0 ? (
                    <p className="flex items-center gap-1.5 text-sm text-neutral-600 dark:text-neutral-400 mb-3">
                        <Images size={15} aria-hidden="true" className="shrink-0" />
                        {t("photos", { count: image_count })}
                    </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-neutral-500 dark:text-neutral-400">
                    {created_at && <ShowClientTime datetimeString={created_at} variant="date" className="" />}
                    {showUpdated && (
                        <span>
                            {t("updated")} <ShowClientTime datetimeString={updated_at} variant="date" className="" />
                        </span>
                    )}
                    {tags.map((tag) => (
                        <span
                            key={tag}
                            className="bg-primary-100 dark:bg-primary-900 text-primary-700 dark:text-primary-300 font-semibold px-2.5 py-0.5 rounded-sm"
                        >
                            {tag}
                        </span>
                    ))}
                    {author_name && (
                        <span>
                            {t("author")}:{" "}
                            <Link
                                href={`/blogs/author/${encodeURIComponent(author_name)}`}
                                className="relative z-10 -my-1.5 inline-block py-1.5 text-primary-700 dark:text-primary-300 hover:underline"
                            >
                                {author_name}
                            </Link>
                        </span>
                    )}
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
        </article>
    );
}
