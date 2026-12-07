"use client";

import { useMemo } from "react";
import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";

/**
 * 巢狀 `NextIntlClientProvider` 的 `messages` 是**整份取代**、不是合併（use-intl `IntlProvider` 原始碼），
 * 所以在 client 端與父層合併：server 只需傳這一段的 namespace，不必把全站共用的再送一次。
 */
export default function MergeMessages({ messages, children }: { messages: Record<string, unknown>; children: React.ReactNode }) {
    const parent = useMessages();
    const locale = useLocale();
    const merged = useMemo(() => ({ ...parent, ...messages }), [parent, messages]);
    return (
        <NextIntlClientProvider locale={locale} messages={merged}>
            {children}
        </NextIntlClientProvider>
    );
}
