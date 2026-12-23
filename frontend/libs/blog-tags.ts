import type { BlogTag } from "@/types";

/** 每個標籤一定有的語系（後端 `services/blog_tags.rs` 保證），其他語系沒有名稱時退回它 */
const BASE_LOCALE = "zh-TW";

/** 標籤要顯示的樣子：代號（網址用）+ 目前語系的名稱 */
export interface NamedTag {
    slug: string;
    name: string;
}

/** 與後端 `lower()` 比對同規則：去頭尾空白、不分大小寫 */
export const tagKey = (tag: string) => tag.trim().toLowerCase();

/** 一個標籤在某語系的名稱：沒有翻譯退回中文 */
function labelOf(tag: BlogTag, locale: string): string {
    return tag.labels[locale as keyof BlogTag["labels"]] ?? tag.labels[BASE_LOCALE] ?? tag.slug;
}

/** 代號 → 名稱。查不到（標籤清單抓取失敗、快取還沒更新）就顯示代號 */
export function nameTags(slugs: readonly string[], tags: readonly BlogTag[], locale: string): NamedTag[] {
    const bySlug = new Map(tags.map((tag) => [tag.slug, tag]));
    return slugs.map((slug) => {
        const tag = bySlug.get(slug);
        return { slug, name: tag ? labelOf(tag, locale) : slug };
    });
}

/** 用代號或任一語系的名稱找標籤。舊網址 `?tag=經濟` 靠這個找到 `economy` */
export function findTag(raw: string, tags: readonly BlogTag[]): BlogTag | undefined {
    const key = tagKey(raw);
    return tags.find((tag) => tag.slug === key)
        ?? tags.find((tag) => Object.values(tag.labels).some((label) => label && tagKey(label) === key));
}
