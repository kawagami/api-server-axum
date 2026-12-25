import "./style.css";
import { Component, StrictMode, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import AdminLayout from "@/app/admin/layout";
import PublicError from "@/app/[locale]/(public)/error";
import AdminErrorBoundary from "@/components/admin/admin-error-boundary";
import NavigationProgress from "@/components/navigation-progress";
import ThemeBackground from "@/components/theme-background";
import { getPublicSettings } from "@/api/settings";
import { normalizeRotation, resolveActiveTheme } from "@/libs/site-theme";
import { WsProvider } from "@/libs/ws-context";
import { loadBlog, prefetchOnHover } from "./blog";
import { boot } from "@/runtime/boot";
import { keepEarlyInput } from "./early-input";
import { setRequestLocale } from "@/i18n/messages";
import { notFound } from "@/runtime/interrupt";
import { loadFirst, Router, type RouterConfig, type View } from "@/runtime/router";
import { adminFrame, isAdmin, loadingOf, metadataOf, notFoundPage, pages, preparePage, publicFrame, renderPage, titleOf } from "./site";

const LOCALE = /^\/(zh-TW|ja|en)(?=\/|$)/;
const BLOG = /^\/[^/]+\/blogs(\/|$)/;
/** 沒有語系的網址（伺服器回 404）用文件的語系 */
const localeOf = (path: string) => LOCALE.exec(path)?.[1] ?? document.documentElement.lang;

/** 外框載過一次就留著；主題可能剛被後台改掉，順便更新 */
let applyTheme: () => void = () => {};

const config: RouterConfig = {
    find(url, first) {
        const admin = isAdmin(url.pathname);
        const frame = admin ? "admin" : localeOf(url.pathname);
        if (!admin) setRequestLocale(frame);
        if (first && boot.notFound) {
            return async () => ({ title: document.title, loading: null, frame, stream: admin, render: notFound });
        }
        if (!admin && LOCALE.test(url.pathname) && BLOG.test(url.pathname)) return () => loadBlog(url, first, frame);
        for (const entry of pages) {
            const m = entry.pattern.exec(url.pathname);
            if (!m) continue;
            const params = Object.fromEntries(entry.params.map((name, i) => [name, decodeURIComponent(m[i + 1])]));
            return async () => {
                await preparePage(entry, frame);
                const [metadata, loading] = await Promise.all([metadataOf(entry, params), loadingOf(entry)]);
                return {
                    title: titleOf(metadata, admin),
                    loading,
                    frame: entry.path === "/admin/login" ? "login" : frame,
                    stream: admin,
                    render: (isFirst) => renderPage(entry, params, url.searchParams, isFirst && !admin),
                };
            };
        }
        return null;
    },
    frame(key, children) {
        applyTheme();
        if (key === "login") return Promise.resolve(<AdminLayout>{children}</AdminLayout>);
        return key === "admin" ? adminFrame(children) : publicFrame(key, children);
    },
    notFound: (frame) => notFoundPage(frame === "admin"),
    error(error, retry, fullscreen) {
        // 前台的錯誤頁要有翻譯，外框載不出來時退回全螢幕那一種
        if (!isAdmin(location.pathname) && !fullscreen) return <PublicError error={error} retry={retry} />;
        const page = <AdminErrorBoundary retry={retry} fullscreen={fullscreen} />;
        return fullscreen ? <AdminLayout>{page}</AdminLayout> : page;
    },
    shown({ title, frameKey }: View) {
        if (title) document.title = title;
        if (frameKey) document.documentElement.lang = LOCALE.test(`/${frameKey}`) ? frameKey : "zh-TW";
    },
};

/** 元件畫到一半出錯：不要整頁空白 */
class CrashBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
    state = { error: null };
    static getDerivedStateFromError(error: unknown) {
        return { error };
    }
    render() {
        if (!this.state.error) return this.props.children;
        return <Crash error={this.state.error} />;
    }
}
const CRASH_TEXT: Record<string, [string, string]> = {
    ja: ["ページでエラーが発生しました", "再読み込み"],
    en: ["Something went wrong on this page", "Reload"],
};
function Crash({ error }: { error: unknown }) {
    const [message, reload] = CRASH_TEXT[document.documentElement.lang] ?? ["頁面發生錯誤", "重新載入"];
    // 路由可能就是出錯的那個，不能用需要路由的連結元件
    return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-4" role="alert">
            <p>{message}{error instanceof Error && <>：{error.message}</>}</p>
            <button type="button" className="rounded-lg bg-primary-700 px-4 py-2 text-sm text-white" onClick={() => location.reload()}>{reload}</button>
        </main>
    );
}

/** 全站風格。後台改了主題，這一頁也要立刻跟著變 */
function Theme() {
    const [theme, setTheme] = useState(boot.theme);
    useEffect(() => {
        applyTheme = () => void getPublicSettings().then((s) => {
            const next = resolveActiveTheme(s.site_theme, normalizeRotation(s.theme_rotation));
            document.documentElement.dataset.theme = next;
            setTheme(next);
        }).catch(() => {});
        return () => { applyTheme = () => {}; };
    }, []);
    return <ThemeBackground theme={theme} />;
}

function App({ first }: { first: View }) {
    useLayoutEffect(restoreInput, []);
    return (
        <CrashBoundary>
            <WsProvider hasSession={boot.hasSession} wsUrl={boot.wsUrl} lostLabel={boot.lostLabel}>
                <Theme />
                <Router first={first}><NavigationProgress /></Router>
            </WsProvider>
        </CrashBoundary>
    );
}

const first = await loadFirst(config);
const root = document.getElementById("root")!;
const restoreInput = keepEarlyInput(root);
createRoot(root).render(<StrictMode><App first={first} /></StrictMode>);
prefetchOnHover();
