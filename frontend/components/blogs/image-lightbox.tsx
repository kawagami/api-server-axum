"use client";

import { useCallback, useRef, useState } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import useDialog from "@/hooks/useDialog";

interface ZoomItem {
    src: string;
    alt: string;
    width: number | null;
    height: number | null;
    blur: string | null;
}

/** 讀 `MarkdownImage` 放大鈕上的 data-zoom-*（寬高沒給＝外部圖，不走 next/image 最佳化） */
function readItem(el: HTMLElement): ZoomItem {
    const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : null);
    return {
        src: el.dataset.zoomSrc ?? "",
        alt: el.dataset.zoomAlt ?? "",
        width: num(el.dataset.zoomW),
        height: num(el.dataset.zoomH),
        blur: el.dataset.zoomBlur || null,
    };
}

/** 滑動多少 px 才算換張（小於這個當作點擊／手抖） */
const SWIPE_PX = 50;

/**
 * 文章內文的點圖放大。內文圖片由 `MarkdownImage`（server component）包成
 * `<button data-zoom-src …>`，這裡在外層容器用事件委派接點擊 —— 不必把整篇 markdown 搬成 client component。
 * 圖片清單在點開當下從 DOM 收集，順序＝內文順序。
 *
 * 操作：← → 換張、Esc 關閉（useDialog）、手機左右滑、點黑底關閉。
 * 2026-12-11 巡檢：相簿文 13～29 張圖只能一路往下捲，看不了大圖。
 */
export default function ImageLightbox({ children, className }: { children: React.ReactNode; className?: string }) {
    const t = useTranslations("BlogArticle");
    const containerRef = useRef<HTMLDivElement>(null);
    const [items, setItems] = useState<ZoomItem[]>([]);
    const [index, setIndex] = useState<number | null>(null);
    const open = index !== null;
    const close = useCallback(() => setIndex(null), []);
    const dialogRef = useDialog<HTMLDivElement>(open, close);
    const touchX = useRef<number | null>(null);

    const step = useCallback(
        (delta: number) => setIndex((i) => (i === null || items.length === 0 ? i : (i + delta + items.length) % items.length)),
        [items.length],
    );

    function onContainerClick(e: React.MouseEvent) {
        const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-zoom-src]");
        if (!btn || !containerRef.current?.contains(btn)) return;
        const all = Array.from(containerRef.current.querySelectorAll<HTMLElement>("[data-zoom-src]"));
        setItems(all.map(readItem));
        setIndex(Math.max(0, all.indexOf(btn)));
    }

    function onKeyDown(e: React.KeyboardEvent) {
        if (e.key === "ArrowLeft") {
            e.preventDefault();
            step(-1);
        } else if (e.key === "ArrowRight") {
            e.preventDefault();
            step(1);
        }
    }

    const item = index !== null ? items[index] : null;
    const multi = items.length > 1;
    const navBtn =
        "absolute top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-2 text-white hover:bg-black/70 focus-visible:outline-2 focus-visible:outline-white";

    return (
        <>
            <div ref={containerRef} onClick={onContainerClick} className={className}>
                {children}
            </div>
            {item && (
                <div
                    ref={dialogRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label={t("lightbox")}
                    onKeyDown={onKeyDown}
                    onClick={(e) => {
                        if (e.target === e.currentTarget) close();
                    }}
                    onTouchStart={(e) => {
                        touchX.current = e.touches[0]?.clientX ?? null;
                    }}
                    onTouchEnd={(e) => {
                        const start = touchX.current;
                        touchX.current = null;
                        const end = e.changedTouches[0]?.clientX;
                        if (start === null || end === undefined || !multi) return;
                        if (end - start > SWIPE_PX) step(-1);
                        else if (start - end > SWIPE_PX) step(1);
                    }}
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-2 sm:p-8"
                >
                    {item.width && item.height ? (
                        <Image
                            key={item.src}
                            src={item.src}
                            alt={item.alt}
                            width={item.width}
                            height={item.height}
                            sizes="100vw"
                            // 大圖要從最佳化服務現抓，先鋪模糊預覽，否則載完前整個畫面只有黑底
                            placeholder={item.blur ? "blur" : "empty"}
                            blurDataURL={item.blur ?? undefined}
                            style={{ objectFit: "contain" }}
                            loading="eager"
                            className="max-h-[calc(100svh-6rem)] w-auto max-w-full object-contain"
                        />
                    ) : (
                        <Image
                            key={item.src}
                            src={item.src}
                            alt={item.alt}
                            width={1600}
                            height={1200}
                            unoptimized
                            loading="eager"
                            className="max-h-[calc(100svh-6rem)] w-auto h-auto max-w-full object-contain"
                        />
                    )}

                    <div className="absolute inset-x-0 top-0 flex items-center justify-between gap-2 p-3 text-sm text-white">
                        <span aria-live="polite" className="tabular-nums">
                            {multi && t("lightboxCounter", { current: (index ?? 0) + 1, total: items.length })}
                        </span>
                        <div className="flex items-center gap-1">
                            <a
                                href={item.src}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={t("lightboxOriginal")}
                                title={t("lightboxOriginal")}
                                className="rounded-full p-2 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
                            >
                                <ExternalLink size={20} aria-hidden="true" />
                            </a>
                            <button
                                type="button"
                                onClick={close}
                                data-autofocus
                                aria-label={t("lightboxClose")}
                                className="rounded-full p-2 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white"
                            >
                                <X size={22} aria-hidden="true" />
                            </button>
                        </div>
                    </div>

                    {multi && (
                        <>
                            <button type="button" onClick={() => step(-1)} aria-label={t("lightboxPrev")} className={`${navBtn} left-2 sm:left-4`}>
                                <ChevronLeft size={28} aria-hidden="true" />
                            </button>
                            <button type="button" onClick={() => step(1)} aria-label={t("lightboxNext")} className={`${navBtn} right-2 sm:right-4`}>
                                <ChevronRight size={28} aria-hidden="true" />
                            </button>
                        </>
                    )}
                </div>
            )}
        </>
    );
}
