// 元件外取翻譯。目前語系存在模組變數，由 rust-frontend/web/main.tsx 在載入頁面前設定；元件裡用 use-intl 的 useTranslations
import { createTranslator, type useTranslations } from "use-intl";
import { routing } from "@/i18n/routing";

type Messages = Record<string, unknown>;
type Load = () => Promise<{ default: Messages }>;
/** 外框與部落格用的翻譯。各頁自己的在路由表裡，打包時自動拆（rust-frontend/web/messages.mjs） */
const base = import.meta.glob<{ default: Messages }>("../messages/*.json", { query: "?base" });
/** 目前載過的，換頁時累加 */
const loaded: Record<string, Messages> = {};

let locale: string = routing.defaultLocale;
export function setRequestLocale(next: string): void {
    locale = next;
}
export async function getLocale(): Promise<string> {
    return locale;
}

/** 這個語系目前有的全部翻譯。`page` 是那一頁另外要的，載入頁面前先給一次，之後就都拿得到 */
export async function getMessages(l: string = locale, page?: Load): Promise<Messages> {
    const files = await Promise.all([base[`../messages/${l}.json`](), page?.()]);
    const now = (loaded[l] ??= {});
    const all: Messages = Object.assign({}, ...files.map((f) => f?.default));
    // 沒有新的就回同一個物件：換了的話，重抓資料時整頁會跟著重跑
    return Object.keys(all).every((k) => k in now) ? now : (loaded[l] = { ...now, ...all });
}

export async function getTranslations(arg: string | { locale: string; namespace: string }): Promise<ReturnType<typeof useTranslations>> {
    const { locale: l, namespace } = typeof arg === "string" ? { locale, namespace: arg } : arg;
    return createTranslator({ locale: l, namespace, messages: await getMessages(l) }) as ReturnType<typeof useTranslations>;
}
