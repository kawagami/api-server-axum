import { routing } from "@/i18n/routing";

export const SITE_NAME = "Kawa's Homes";

/**
 * 預設分享圖（`app/opengraph-image.tsx`）。頁面自己寫了 `openGraph` 就要帶上這個：
 * metadata 是**淺合併**，子頁一定義 `openGraph` 整個物件就被換掉，根目錄的預設圖跟著消失。
 */
export const DEFAULT_OG_IMAGES = ["/opengraph-image"];

/**
 * 多語系頁面的 canonical + hreflang 單一來源。
 * 三個語系是同一份內容的不同語言版本，沒有 alternates.languages 的話搜尋引擎會當成重複內容。
 * x-default 指向預設語系（routing.defaultLocale）。
 *
 * @param locale 當前語系
 * @param path   locale 之後的路徑，開頭要有 `/`；首頁傳空字串
 * @param available 這頁實際有哪些語系的內容（文章翻譯用，預設全部）。不在裡面的語系顯示的是原文，
 *                  所以不宣告 hreflang，canonical 也指回預設語系那一頁
 */
export function localeAlternates(
    locale: string,
    path: string = "",
    available: readonly string[] = routing.locales,
) {
    const languages = Object.fromEntries(
        available.map((l) => [l, `/${l}${path}`]),
    ) as Record<string, string>;

    return {
        canonical: `/${available.includes(locale) ? locale : routing.defaultLocale}${path}`,
        languages: {
            ...languages,
            "x-default": `/${routing.defaultLocale}${path}`,
        },
    };
}
