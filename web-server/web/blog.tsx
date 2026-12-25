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

interface Fetched { ok: boolean; status: number; url: string; html: string }

async function fetchHtml(href: string): Promise<Fetched> {
    const res = await fetch(href, { headers: { Accept: "text/html" }, cache: "no-store" });
    return { ok: res.ok, status: res.status, url: res.url, html: await res.text() };
}

const ARTICLE = /^\/[^/]+\/blogs\/[0-9a-f-]{36}$/;
/** 停這麼久才算有意思要點；滑鼠只是經過不抓 */
const HOVER_MS = 80;
/** 太久沒點就不用了，免得看到舊內容 */
const PREFETCH_TTL_MS = 10_000;
let prefetched: { href: string; at: number; page: Promise<Fetched> } | null = null;

/** 預先抓好的只用一次；沒有、過期或失敗就現抓 */
async function takeHtml(href: string): Promise<Fetched> {
    const hit = prefetched;
    if (hit?.href !== href) return fetchHtml(href);
    prefetched = null;
    if (Date.now() - hit.at > PREFETCH_TTL_MS) return fetchHtml(href);
    const page = await hit.page.catch(() => null);
    return page?.ok ? page : fetchHtml(href);
}

/** 滑鼠停在文章連結上就先抓那一頁。觸控不做：捲動時手指會一直碰到連結，抓了也用不到 */
export function prefetchOnHover() {
    let hovered: Element | null = null;
    let timer: number | undefined;
    document.addEventListener("pointerover", (e) => {
        const a = e.pointerType === "mouse" ? (e.target as Element).closest("a") : null;
        if (a === hovered) return;
        hovered = a;
        clearTimeout(timer);
        if (!a || a.target || a.origin !== location.origin || !ARTICLE.test(a.pathname) || a.pathname === location.pathname) return;
        if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
        const href = a.origin + a.pathname + a.search;
        timer = window.setTimeout(() => {
            if (prefetched?.href === href && Date.now() - prefetched.at < PREFETCH_TTL_MS) return;
            const page = fetchHtml(href);
            page.catch(() => {}); // 點下去時會重抓，這裡不用報錯
            prefetched = { href, at: Date.now(), page };
        }, HOVER_MS);
    });
}

/** 第一頁直接用文件裡的內容；之後換頁向伺服器要整頁 HTML 再取出來 */
export async function loadBlog(url: URL, first: boolean, frame: string): Promise<LoadedPage> {
    let doc = document;
    let href: string | undefined;
    if (!first) {
        const res = await takeHtml(url.origin + url.pathname + url.search);
        if (res.status !== 404 && !res.ok) throw new Error(`${url.pathname}: ${res.status}`);
        doc = new DOMParser().parseFromString(res.html, "text/html");
        const final = new URL(res.url); // 標籤的舊網址、超過的頁碼會被轉走
        href = final.pathname + final.search;
        if (res.status === 404) return { title: doc.title, loading: null, frame, stream: false, href, render: notFound };
    }
    const html = contentOf(doc);
    const title = doc.title;
    // 重抓（隱藏文章、改標籤之後）要拿新的，不能重用這次的
    return { title, loading: null, frame, stream: false, href, render: () => <BlogHtml key={html} html={html} /> };
}
