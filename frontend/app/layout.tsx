import "./globals.css";
import { WsProvider } from "@/libs/ws-context";
import ThemeBackground from "@/components/theme-background";
import NavigationProgress from "@/components/navigation-progress";
import { getPublicSettings } from "@/api/settings";
import { resolveActiveTheme, normalizeRotation } from "@/libs/site-theme";
import { resolveDefaultColorMode } from "@/libs/color-mode";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { SITE_NAME } from "@/libs/seo";

// 沒自帶 description 的頁面會繼承這裡的預設值，寫死中文等於三語系都吃到中文描述，
// 故走 generateMetadata 從 messages 取（Home.metaDescription 是站台描述的單一來源）。
export async function generateMetadata(): Promise<Metadata> {
    const t = await getTranslations('Home');
    return {
        metadataBase: new URL("https://kawa.homes"),
        // template 讓各頁只填自己的短標題，站名統一由這裡接（後台 app/admin/layout.tsx 有自己的 template）
        title: { template: `%s｜${SITE_NAME}`, default: SITE_NAME },
        description: t('metaDescription'),
    };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
    const [cookieStore, publicSettings, locale, tWs] = await Promise.all([
        cookies(),
        getPublicSettings(),
        getLocale(),
        getTranslations('Ws'),
    ]);
    // 全站風格：site_theme 是具體主題 → 固定；是 'auto' → 依 theme_rotation + 當天星期（Asia/Taipei）輪播
    // layout 因 cookies() 為動態渲染、每 request 重算，跨午夜自動換主題不受 60s settings cache 影響
    const siteTheme = resolveActiveTheme(publicSettings.site_theme, normalizeRotation(publicSettings.theme_rotation));
    // 只傳「是否有 session」的布林值；token 本體不進 RSC payload，
    // WS 連線身分由 client 打 /api/auth/ws-ticket 換一次性票
    const hasSession = cookieStore.has('session');

    // 深淺色：使用者 cookie ＞ admin 預設 ＞ 系統偏好
    const themeCookie = cookieStore.get('theme')?.value;   // dark / light / undefined
    const defaultMode = resolveDefaultColorMode(publicSettings.default_color_mode);
    const isDark = themeCookie ? themeCookie === 'dark' : defaultMode === 'dark';
    const followSystem = !themeCookie && defaultMode === 'system';

    // lang 跟著當前語系走：寫死 zh-TW 會讓英文頁被螢幕閱讀器用中文發音，搜尋引擎也判錯語言
    return (
        <html lang={locale} className={isDark ? 'dark' : ''} data-theme={siteTheme} suppressHydrationWarning>
            <head>
                {followSystem && (
                    <script dangerouslySetInnerHTML={{ __html: `(function(){try{if(window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.classList.add('dark');}}catch(e){}})();` }} />
                )}
            </head>
            <body className="min-h-svh bg-linear-to-b from-primary-50 to-neutral-100 text-neutral-800 dark:from-primary-950 dark:to-neutral-900 dark:text-neutral-100">
                <WsProvider hasSession={hasSession} wsUrl={process.env.WS_URL ?? ''} lostLabel={tWs('disconnected')}>
                    <NavigationProgress />
                    <ThemeBackground theme={siteTheme} />
                    {children}
                </WsProvider>
            </body>
        </html>
    );
}
