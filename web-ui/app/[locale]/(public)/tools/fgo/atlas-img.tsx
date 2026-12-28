import { cn } from "@/libs/cn";

/**
 * Atlas CDN（static.atlasacademy.io）的頭像 / 技能圖示。
 * 直接用 img：runtime/image 只替自家媒體庫的圖產生縮圖網址，對外部小圖沒有作用。
 */
export default function AtlasImg({ src, alt = "", size, className }: { src?: string; alt?: string; size: number; className?: string }) {
    if (!src) return <span aria-hidden className={cn("inline-block shrink-0 rounded bg-neutral-200 dark:bg-neutral-700", className)} style={{ width: size, height: size }} />;
    return (
        // 外部 CDN 小圖，沒有本站縮圖（見檔頭）
        <img src={src} alt={alt} width={size} height={size} loading="lazy" decoding="async" className={cn("shrink-0 rounded", className)} />
    );
}
