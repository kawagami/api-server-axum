import { cn } from "@/libs/cn";

/**
 * Atlas CDN（static.atlasacademy.io）的頭像 / 技能圖示。
 * 刻意不用 next/image：圖片最佳化會由 VPS（1 核 1G）代抓代縮，對外部小圖沒有意義。
 */
export default function AtlasImg({ src, alt = "", size, className }: { src?: string; alt?: string; size: number; className?: string }) {
    if (!src) return <span aria-hidden className={cn("inline-block shrink-0 rounded bg-neutral-200 dark:bg-neutral-700", className)} style={{ width: size, height: size }} />;
    return (
        // eslint-disable-next-line @next/next/no-img-element -- 外部 CDN 小圖，不走 VPS 圖片最佳化（理由見檔頭）
        <img src={src} alt={alt} width={size} height={size} loading="lazy" decoding="async" className={cn("shrink-0 rounded", className)} />
    );
}
