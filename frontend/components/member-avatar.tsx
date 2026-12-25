import { useEffect, useRef, useState } from "react";

/**
 * 會員頭像（OAuth 外部網址，例如 Google 的 lh3.googleusercontent.com）。
 * 收斂前 5 處各自手寫 `<img>`，只有排行榜有破圖備援、只有排行榜和後台會員詳情帶 `referrerPolicy`：
 * - `referrerPolicy="no-referrer"`：Google 頭像在帶 Referer 時可能回 403，變成破圖
 * - 失敗時換成 `fallback`（首字母／人形圖示由呼叫端決定，各處底色不同）
 * - 不走 runtime/image：縮圖端點只收 media.kawa.homes 的圖
 * 圖可能在 onError 掛上前就載入失敗（快取住的失敗結果）—— 掛載時再看一次 `complete && naturalWidth === 0`。
 * 沒有 src 時直接顯示 fallback，所以呼叫端不必自己判斷 `avatar_url ?`。
 */
export default function MemberAvatar({
    src,
    alt = "",
    className,
    fallback,
}: {
    src: string | null | undefined;
    /** 旁邊已有名字時留空（裝飾用），免得螢幕閱讀器念兩次 */
    alt?: string;
    className: string;
    fallback: React.ReactNode;
}) {
    const [failedSrc, setFailedSrc] = useState<string | null>(null);
    const imgRef = useRef<HTMLImageElement>(null);

    useEffect(() => {
        const img = imgRef.current;
        // 掛載前就失敗的圖：onError 錯過了，這裡補判（setState 只在確定失敗時發生一次）
        if (img && src && img.complete && img.naturalWidth === 0) setFailedSrc(src);
    }, [src]);

    if (!src || failedSrc === src) return <>{fallback}</>;
    return (
        <img
            ref={imgRef}
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setFailedSrc(src)}
            className={className}
        />
    );
}
