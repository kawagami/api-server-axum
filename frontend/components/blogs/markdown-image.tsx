import Image from '@/runtime/image';
import type { ImagePlaceholder } from '@/types';

/**
 * markdown 內文的 `<img>`（server / client component 皆可用）。
 *
 * 站內圖有後端下發的版位資訊時：用原圖真實寬高預留版位（免 CLS），並以 `placeholder="blur"`
 * 在原圖載入前顯示模糊小圖。`sizes` 必帶 —— 沒有它 runtime/image 會依 `width` 出 1x/2x srcset，
 * 寬 4000 的原圖在 1x 就會抓 3840w，比內文欄寬大好幾倍。
 * 外部圖沒有版位資訊，退回 800×600 + auto 尺寸。
 */
export default function MarkdownImage({ src, alt, images, zoomLabel }: {
    src?: string | Blob;
    alt?: string;
    images?: Record<string, ImagePlaceholder>;
    /**
     * 給了就包成放大鈕（前台文章頁，搭配外層的 `ImageLightbox` 事件委派）。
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
