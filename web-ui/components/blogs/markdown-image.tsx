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
export default function MarkdownImage({ src, alt, images }: {
    src?: string | Blob;
    alt?: string;
    images?: Record<string, ImagePlaceholder>;
}) {
    const url = typeof src === 'string' ? src : '';
    const meta = images?.[url];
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
