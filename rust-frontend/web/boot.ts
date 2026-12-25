import type { SiteTheme } from "@/libs/site-theme";

/** 伺服器隨 HTML 帶下來的資料（src/shell.rs 的 `boot`） */
export interface Boot {
    /** 目前登入的管理員（只有後台頁有） */
    me: unknown;
    /** 有沒有後台 session（WebSocket 要不要先換票） */
    hasSession: boolean;
    /** 登入中的會員 id */
    member: string | null;
    /** 公開設定（GET /settings/public） */
    settings: unknown;
    wsUrl: string;
    apiPublicUrl: string;
    lostLabel: string;
    theme: SiteTheme;
    /** 這個網址沒有頁面，伺服器已回 404 */
    notFound: boolean;
}

const EMPTY: Boot = {
    me: null, hasSession: false, member: null, settings: {}, wsUrl: "", apiPublicUrl: "", lostLabel: "", theme: "forest", notFound: false,
};

/** 預先產生 HTML 時（Node）沒有 document，當作沒登入 */
export const boot: Boot = import.meta.env.SSR ? EMPTY : JSON.parse(document.body.dataset.boot!);

// 前台程式用 process.env.API_PUBLIC_URL 讀的（vite.config 換成這個）
(globalThis as { apiPublicUrl?: string }).apiPublicUrl = boot.apiPublicUrl;
