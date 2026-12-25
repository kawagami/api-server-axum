// 部落格：內容是 Rust 產生的 HTML（src/page.rs），這裡只把需要互動的幾塊換成 React 元件
import { useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { createPortal } from "react-dom";
import CommentSection from "@/app/[locale]/(public)/blogs/[id]/comment-section";
import BlogEmptyReset from "@/components/blogs/blog-empty-reset";
import BlogSearchBar from "@/components/blogs/blog-search-bar";
import ImageLightbox from "@/components/blogs/image-lightbox";
import Pagination from "@/components/blogs/pagination";
import TagFilterBar from "@/components/blogs/tag-filter-bar";
import { notFound } from "@/runtime/interrupt";
import { followLink, type LoadedPage } from "@/runtime/router";

/** 名稱對應 HTML 裡的 `data-island`，屬性放在 `data-props`（JSON） */
const ISLANDS = {
    search: BlogSearchBar,
    tags: TagFilterBar,
    pagination: Pagination,
    reset: BlogEmptyReset,
    comments: CommentSection,
} as unknown as Record<string, ComponentType<Record<string, unknown>>>;

interface Island { node: HTMLElement; name: string; props: Record<string, unknown> }

function BlogHtml({ html }: { html: string }) {
    const ref = useRef<HTMLDivElement>(null);
    const [islands, setIslands] = useState<Island[]>([]);
    // 在畫面更新前換好，看不到「先消失再出現」
    useLayoutEffect(() => {
        setIslands([...ref.current!.querySelectorAll<HTMLElement>("[data-island]")].map((node) => {
            node.replaceChildren();
            return { node, name: node.dataset.island!, props: JSON.parse(node.dataset.props ?? "{}") };
        }));
    }, []);
    return (
        <>
            <ImageLightbox>
                <div
                    ref={ref}
                    onClick={(e) => {
                        const a = (e.target as Element).closest("a");
                        if (a) followLink(e, a);
                    }}
                    dangerouslySetInnerHTML={{ __html: html }}
                />
            </ImageLightbox>
            {islands.map(({ node, name, props }, i) => {
                const Component = ISLANDS[name];
                return createPortal(<Component {...props} />, node, String(i));
            })}
        </>
    );
}

const contentOf = (doc: Document) => doc.querySelector<HTMLElement>("[data-page]")!.innerHTML;

/** 第一頁直接用文件裡的內容；之後換頁向伺服器要整頁 HTML 再取出來 */
export async function loadBlog(url: URL, first: boolean, frame: string): Promise<LoadedPage> {
    let doc = document;
    let href: string | undefined;
    if (!first) {
        const res = await fetch(url, { headers: { Accept: "text/html" }, cache: "no-store" });
        if (res.status !== 404 && !res.ok) throw new Error(`${url.pathname}: ${res.status}`);
        doc = new DOMParser().parseFromString(await res.text(), "text/html");
        const final = new URL(res.url); // 標籤的舊網址、超過的頁碼會被轉走
        href = final.pathname + final.search;
        if (res.status === 404) return { title: doc.title, loading: null, frame, stream: false, href, render: notFound };
    }
    const html = contentOf(doc);
    const title = doc.title;
    // 重抓（隱藏文章、改標籤之後）要拿新的，不能重用這次的
    return { title, loading: null, frame, stream: false, href, render: () => <BlogHtml key={html} html={html} /> };
}
