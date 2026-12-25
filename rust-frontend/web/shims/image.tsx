import type { ImgHTMLAttributes } from "react";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
    src: string;
    placeholder?: "blur" | "empty";
    blurDataURL?: string;
    unoptimized?: boolean;
};

/** 與 src/image.rs 的 WIDTHS、MEDIA 一致 */
const WIDTHS = [128, 256, 640, 1080, 1920];
const MEDIA = "https://media.kawa.homes/";

/** `next/image` 的瀏覽器版：縮圖由 Rust 伺服器產生，載入前顯示模糊底圖 */
export default function Image({ src, width, placeholder, blurDataURL, unoptimized, style, ...rest }: Props) {
    const blur = placeholder === "blur" && blurDataURL
        ? { backgroundImage: `url("${blurDataURL}")`, backgroundSize: "cover" }
        : undefined;
    const smaller = unoptimized || !src.startsWith(MEDIA) ? [] : WIDTHS.filter((w) => w < Number(width));
    const srcSet = smaller.length
        ? [...smaller.map((w) => `/image/${w}/${src.slice(MEDIA.length)} ${w}w`), `${src} ${width}w`].join(", ")
        : undefined;
    return <img loading="lazy" decoding="async" {...rest} srcSet={srcSet} src={src} width={width} style={{ ...blur, ...style }} />;
}
