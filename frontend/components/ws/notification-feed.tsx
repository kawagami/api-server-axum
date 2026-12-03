"use client";

import { useWsContext } from "@/libs/ws-context";
import PageShell from "@/components/page-shell";
import PageTitle from "@/components/page-title";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { WsNotifyEventType } from "@/types";

const EVENT_TYPES: WsNotifyEventType[] = [
    'stock_completed',
    'stock_failed',
    'blog_created',
    'user_joined',
    'user_left',
    'admin_message',
];

interface FeedEntry {
    key: number;
    type: WsNotifyEventType;
    data: unknown;
    ts: string;
}

let seq = 0;

type WsT = (key: string, values?: Record<string, string>) => string;

/** 事件 → 給人看的標題與內容（資料形狀同 ws-toast.tsx）；會員收不到的上線／下線事件回 null 不顯示 */
function describeEntry(entry: FeedEntry, t: WsT): { title: string; body?: string; from?: string } | null {
    const d = (entry.data ?? {}) as Record<string, string | undefined>;
    switch (entry.type) {
        case "blog_created":
            return { title: t("blogCreated"), body: d.title };
        case "stock_completed":
            return { title: t("stockCompleted"), body: d.stock_name ? `${d.stock_name}（${d.stock_no ?? ""}）` : d.stock_no };
        case "stock_failed":
            return { title: t("stockFailed"), body: t("stockNo", { no: d.stock_no ?? "" }) };
        case "admin_message":
            return { title: t("adminMessage"), body: d.content, from: d.from };
        default:
            return null;
    }
}

export default function NotificationFeed() {
    const { subscribe, unsubscribe } = useWsContext();
    const t = useTranslations("Ws");
    const locale = useLocale();
    const [entries, setEntries] = useState<FeedEntry[]>([]);

    useEffect(() => {
        // 時區釘死台北、locale 跟隨語系（裸 toLocaleTimeString 會跟著瀏覽器跑，同一份資料各人不同）
        const timeFmt = new Intl.DateTimeFormat(locale, {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            timeZone: "Asia/Taipei",
        });
        const handlers = EVENT_TYPES.map(type => {
            const fn = (data: unknown) => {
                setEntries(prev =>
                    [{ key: ++seq, type, data, ts: timeFmt.format(new Date()) }, ...prev].slice(0, 100)
                );
            };
            subscribe(type, fn);
            return { type, fn };
        });

        return () => {
            handlers.forEach(({ type, fn }) => unsubscribe(type, fn));
        };
    }, [subscribe, unsubscribe, locale]);

    return (
        <PageShell width="form" className="flex flex-col gap-3">
            <PageTitle title={t("feedTitle")} />
            {entries.length === 0 ? (
                <>
                    <p className="text-neutral-500 dark:text-neutral-400 text-sm">{t("waiting")}</p>
                    {/* 只說「等待事件」看不出會收到什麼、會不會保留 */}
                    <p className="text-neutral-400 dark:text-neutral-500 text-xs">{t("waitingHint")}</p>
                </>
            ) : (
                entries.map(entry => {
                    // 以前直接印事件代號（blog_created）加 JSON，像除錯畫面；改成和右下角 toast（ws-toast.tsx）同一套說法
                    const text = describeEntry(entry, t);
                    if (!text) return null;
                    return (
                        <div key={entry.key} className="bg-white dark:bg-neutral-800 rounded-lg p-4 shadow-sm text-sm flex flex-col gap-1">
                            <div className="flex items-baseline justify-between gap-3">
                                <span className="text-primary-600 dark:text-primary-400 font-semibold">{text.title}</span>
                                <span className="text-neutral-400 text-xs tabular-nums shrink-0">{entry.ts}</span>
                            </div>
                            {text.body && <p className="text-neutral-700 dark:text-neutral-300 wrap-break-word">{text.body}</p>}
                            {text.from && <p className="text-neutral-500 dark:text-neutral-400 text-xs">— {text.from}</p>}
                        </div>
                    );
                })
            )}
        </PageShell>
    );
}
