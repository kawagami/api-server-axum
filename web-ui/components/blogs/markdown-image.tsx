import Image from '@/runtime/image';
import type { ImagePlaceholder } from '@/types';

/**
 * markdown 內文的 `<img>`（後台預覽用）。
 *
 * 站內圖有後端下發的版位資訊時：用原圖真實寬高預留版位（免 CLS），並以 `placeholder="blur"`
 * 在原圖載入前顯示模糊小圖。`sizes` 必帶 —— 沒有它瀏覽器會當成 100vw 挑圖，
 * 寬螢幕會抓到比內文欄寬大很多的圖。
 * 外部圖沒有版位資訊，退回 800×600 + auto 尺寸。
 */
export default function MarkdownImage({ src, alt, images, zoomLabel }: {
    src?: string | Blob;
    alt?: string;
    images?: Record<string, ImagePlaceholder>;
    /**
     * 給了就包成放大鈕。目前沒有呼叫端：前台文章頁的放大鈕由 web-server/src/markdown.rs 的 `image_html` 產生。
     * 值是按鈕的無障礙名稱（「放大圖片：…」）。
     */
    zoomLabel?: string;
}) {
    const url = typeof src === 'string' ? src : '';
    const meta = images?.[url];
    const img = renderImage(url, alt, meta);
    if (!zoomLabel || !url) return img;
    return (
        <button
            type="button"
            data-zoom-src={url}
            data-zoom-alt={alt || ''}
            data-zoom-w={meta?.width}
            data-zoom-h={meta?.height}
            data-zoom-blur={meta?.blur_data_url ?? undefined}
            aria-label={zoomLabel}
            className="inline-block max-w-full cursor-zoom-in rounded-sm align-top focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-500"
        >
            {img}
        </button>
    );
}

function renderImage(url: string, alt: string | undefined, meta: ImagePlaceholder | undefined) {
    if (!meta) {
        return (
            <Image
                src={url}
                alt={alt || ''}
                width={800}
                height={600}
                style={{ width: 'auto', height: 'auto', maxWidth: '100%' }}
            />
        );
    }

    return (
        <Image
            src={url}
            alt={alt || ''}
            width={meta.width}
            height={meta.height}
            sizes="(max-width: 768px) 100vw, 768px"
            placeholder={meta.blur_data_url ? 'blur' : 'empty'}
            blurDataURL={meta.blur_data_url ?? undefined}
            style={{ maxWidth: '100%', height: 'auto' }}
        />
    );
}
