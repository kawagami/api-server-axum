// `next-intl/server` 的瀏覽器版：目前語系存在模組變數，由路由器在載入頁面前設定
import { createTranslator, type useTranslations } from "next-intl";
import { routing } from "@/i18n/routing";

type Messages = Record<string, unknown>;
const files = import.meta.glob<{ default: Messages }>("../../../frontend/messages/*.json");

let locale: string = routing.defaultLocale;
export function setRequestLocale(next: string): void {
    locale = next;
}
export async function getLocale(): Promise<string> {
    return locale;
}

export async function getMessages(opts?: { locale?: string }): Promise<Messages> {
    return (await files[`../../../frontend/messages/${opts?.locale ?? locale}.json`]()).default;
}

export async function getTranslations(arg: string | { locale: string; namespace: string }): Promise<ReturnType<typeof useTranslations>> {
    const { locale: l, namespace } = typeof arg === "string" ? { locale, namespace: arg } : arg;
    return createTranslator({ locale: l, namespace, messages: await getMessages({ locale: l }) }) as ReturnType<typeof useTranslations>;
}
