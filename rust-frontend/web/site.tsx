// 每一頁的載入方式：瀏覽器（main.tsx）與預先產生 HTML（prerender.tsx）共用
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import pages, { type PageEntry } from "virtual:routes";
import AdminLayout from "@/app/admin/layout";
import AdminMainLayout from "@/app/admin/(main)/layout";
import AdminNotFound from "@/app/admin/(main)/not-found";
import LocaleNotFound from "@/app/[locale]/(public)/not-found";
import PublicLayout from "@/app/[locale]/(public)/layout";
import { SITE_NAME } from "@/libs/seo";
import { hostOf } from "./async-host";
import { resolveAsync } from "./async-tree";
import { getMessages, setRequestLocale } from "./shims/intl";

export { pages };
type Params = Record<string, string>;

export const isAdmin = (path: string) => path === "/admin" || path.startsWith("/admin/");

/** 由外到內合併，內層蓋掉外層（同 Next.js）；前台沒寫描述的頁用站台描述（app/layout.tsx） */
export async function metadataOf(entry: PageEntry, params: Params): Promise<Metadata> {
    const layers = await Promise.all([entry.page, ...entry.layouts].map(async (load): Promise<Metadata> => {
        const m = await load();
        return (m.generateMetadata ? await m.generateMetadata({ params: Promise.resolve(params) }) : m.metadata) ?? {};
    }));
    const site = isAdmin(entry.path) ? {} : { description: ((await getMessages({ locale: params.locale })).Home as { metaDescription: string }).metaDescription };
    return Object.assign(site, ...layers.reverse());
}

export function titleOf({ title }: Metadata, admin: boolean): string {
    if (title && typeof title === "object" && "absolute" in title) return title.absolute!;
    const suffix = admin ? "後台" : SITE_NAME;
    return title ? `${title as string}｜${suffix}` : suffix;
}

/** 跑一頁的 page.tsx（async 函式，或 `"use client"` 的元件） */
export async function renderPage(entry: PageEntry, params: Params, search: URLSearchParams, waitAll: boolean): Promise<ReactNode> {
    const module = await entry.page();
    // 後台的 layout 只做權限檢查，要先過才抓資料；前台的只是分送翻譯，外框已經給了整份
    if (isAdmin(entry.path)) {
        for (const load of [...entry.layouts].reverse()) await (await load()).default({ children: null });
    }
    const query: Record<string, string | string[]> = {};
    for (const k of new Set(search.keys())) {
        const all = search.getAll(k);
        query[k] = all.length > 1 ? all : all[0];
    }
    const props = { params: Promise.resolve(params), searchParams: Promise.resolve(query) };
    const Page = module.default;
    // 有 metadata 的一定是伺服器元件（Next.js 的規定），是普通函式、可以直接呼叫；其餘是用 hook 的一般元件
    const isServer = !!(module.metadata || module.generateMetadata);
    const tree: ReactNode = isServer ? await (Page as (p: typeof props) => ReactNode | Promise<ReactNode>)(props) : createElement(hostOf(Page) as ComponentType<typeof props>, props);
    return resolveAsync(tree, waitAll);
}

export async function loadingOf(entry: PageEntry): Promise<ReactNode> {
    if (!entry.loading) return null;
    const { default: Loading } = await entry.loading();
    return <Loading />;
}

/** 前台外框（導覽列、頁尾）與翻譯 */
export async function publicFrame(locale: string, children: ReactNode): Promise<ReactNode> {
    setRequestLocale(locale);
    const [messages, layout] = await Promise.all([getMessages({ locale }), PublicLayout({ children }).then((n) => resolveAsync(n, true))]);
    return <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Taipei">{layout}</NextIntlClientProvider>;
}

export async function adminFrame(children: ReactNode): Promise<ReactNode> {
    return <AdminLayout>{await AdminMainLayout({ children })}</AdminLayout>;
}

export const notFoundPage = (admin: boolean) => (admin ? <AdminNotFound /> : LocaleNotFound());
