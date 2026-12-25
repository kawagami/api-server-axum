// 打包時預先產生前台各頁的三語 HTML（搜尋引擎與第一眼用），由 Rust 嵌進執行檔。瀏覽器載好 React 後接手。
// 產物：static/web/pages/{語系}/{頁面}.html，`<!--head-->` 之前是 <head> 內容、之後是頁面內容；
//       static/web/frames/{語系}-{guest|member}.html 是外框，`<!--page-->` 放頁面內容
import type { Metadata } from "next";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { routing } from "@/i18n/routing";
import { WsProvider } from "@/libs/ws-context";
import { boot } from "./boot";
import { getMessages, setRequestLocale } from "./shims/intl";
import Slot from "./shims/slot";
import { StaticRouter } from "./shims/navigation";
import { loadingOf, metadataOf, notFoundPage, pages, publicFrame, renderPage, titleOf } from "./site";

const BASE = "https://kawa.homes";
const out = process.argv[2];
const abs = (url: string | URL) => new URL(String(url), BASE).href.replace(/\/$/, "");

function head(m: Metadata): string {
    const og = m.openGraph as (Metadata["openGraph"] & { type?: string }) | undefined;
    const image = [og?.images].flat()[0] as string | undefined;
    const title = titleOf(m, false);
    const languages = Object.entries((m.alternates?.languages ?? {}) as Record<string, string>);
    return renderToStaticMarkup(
        <>
            <title>{title}</title>
            {m.description && <meta name="description" content={m.description} />}
            {m.robots && <meta name="robots" content="noindex, nofollow" />}
            {m.alternates?.canonical && <link rel="canonical" href={abs(m.alternates.canonical as string)} />}
            {languages.map(([lang, href]) => <link key={lang} rel="alternate" hrefLang={lang} href={abs(href)} />)}
            <meta property="og:title" content={(og?.title as string) ?? title} />
            {(og?.description ?? m.description) && <meta property="og:description" content={og?.description ?? m.description!} />}
            {og?.url && <meta property="og:url" content={abs(og.url)} />}
            <meta property="og:image" content={abs(image ?? "/opengraph-image")} />
            <meta property="og:type" content={og?.type ?? "website"} />
            <meta name="twitter:card" content="summary_large_image" />
            <meta name="twitter:title" content={(og?.title as string) ?? title} />
            {(og?.description ?? m.description) && <meta name="twitter:description" content={og?.description ?? m.description!} />}
            <meta name="twitter:image" content={abs(image ?? "/opengraph-image")} />
        </>,
    );
}

function save(name: string, html: string) {
    const file = path.join(out, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, html);
}

for (const locale of routing.locales) {
    setRequestLocale(locale);
    const messages = await getMessages({ locale });
    const html = (href: string, body: ReactNode) => renderToStaticMarkup(
        <StaticRouter href={href} body={null}>
            <WsProvider hasSession={false} wsUrl="" lostLabel="">
                <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Taipei">{body}</NextIntlClientProvider>
            </WsProvider>
        </StaticRouter>,
    ).replace("<page-slot></page-slot>", "<!--page-->")
        // React 給 `<form action={函式}>` 附的行內程式：是給 hydration 用的，這裡用不到，也過不了 CSP
        .replace(/<script>addEventListener\("submit"[^<]*<\/script>/, "");
    for (const member of [null, "0"]) {
        boot.member = member;
        const frame = await publicFrame(locale, <Slot />);
        save(`frames/${locale}-${member ? "member" : "guest"}.html`, html(`/${locale}`, frame));
    }
    boot.member = null;

    save(`pages/${locale}/404.html`, `${head({ title: messages.NotFound ? (messages.NotFound as { title: string }).title : "404" })}<!--head-->${html(`/${locale}`, await notFoundPage(false))}`);
    for (const entry of pages) {
        if (!entry.path.startsWith("/[locale]")) continue;
        const rest = entry.path.slice("/[locale]".length);
        const params = { locale };
        let body: string;
        try {
            body = html(`/${locale}${rest}`, await renderPage(entry, params, new URLSearchParams(), true));
        } catch (e) {
            body = html(`/${locale}${rest}`, await loadingOf(entry)); // 要登入或要資料的頁：先放骨架
            console.log(`只放骨架：/${locale}${rest}（${(e as Error).message}）`);
        }
        save(`pages/${locale}${rest || "/index"}.html`, `${head(await metadataOf(entry, params))}<!--head-->${body}`);
    }
}
