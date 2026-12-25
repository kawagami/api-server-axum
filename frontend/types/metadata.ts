/** 頁面標題與 SEO 標籤；由 rust-frontend/web 的 site.tsx、prerender.tsx 寫進 HTML */
export interface Metadata {
    /** 站名後綴自動補；`absolute` = 不要補 */
    title?: string | { absolute: string };
    description?: string;
    /** 給了就是不收錄 */
    robots?: { index: false; follow: false };
    alternates?: { canonical: string; languages: Record<string, string> };
    openGraph?: { type?: "website" | "article"; title?: string; description?: string; url?: string; images?: string[] };
}
