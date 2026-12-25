import type { ImgHTMLAttributes } from "react";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "alt"> & {
    src: string;
    alt: string;
    placeholder?: "blur" | "empty";
    blurDataURL?: string;
    unoptimized?: boolean;
    /** 填滿外框（外框要自己 `relative`），不必給寬高 */
    fill?: boolean;
};

/** 與 rust-frontend/src/image.rs 的 WIDTHS、MEDIA 一致 */
const WIDTHS = [128, 256, 640, 1080, 1920];
const MEDIA = "https://media.kawa.homes/";

/** 圖片：縮圖由 Rust 伺服器產生，載入前顯示模糊底圖 */
export default function Image({ src, alt, width, placeholder, blurDataURL, unoptimized, fill, style, ...rest }: Props) {
    const blur = placeholder === "blur" && blurDataURL
        ? { backgroundImage: `url("${blurDataURL}")`, backgroundSize: "cover" }
        : undefined;
    const box = fill ? { position: "absolute", inset: 0, width: "100%", height: "100%" } as const : undefined;
    // 填滿時不知道原圖多寬，每種尺寸都列；要的比原圖大時伺服器會轉去原圖
    const smaller = unoptimized || !src.startsWith(MEDIA) ? [] : WIDTHS.filter((w) => fill || w < Number(width));
    const srcSet = smaller.length
        ? [...smaller.map((w) => `/image/${w}/${src.slice(MEDIA.length)} ${w}w`), ...(fill ? [] : [`${src} ${width}w`])].join(", ")
        : undefined;
    return <img loading="lazy" decoding="async" alt={alt} {...rest} srcSet={srcSet} src={src} width={width} style={{ ...blur, ...box, ...style }} />;
}
