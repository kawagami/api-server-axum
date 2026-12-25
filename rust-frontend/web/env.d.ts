declare module "virtual:routes" {
    import type { Metadata } from "@/types";
    import type { ComponentType, ReactNode } from "react";

    interface PageModule {
        // 各頁的參數不同，在這裡一律當成任意元件
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        default: ComponentType<any> | ((props: any) => ReactNode | Promise<ReactNode>);
        metadata?: Metadata;
        generateMetadata?: (props: { params: Promise<Record<string, string>> }) => Promise<Metadata>;
    }
    export interface PageEntry {
        pattern: RegExp;
        /** 網址裡依序的參數名稱 */
        params: string[];
        /** 例：`/[locale]/tools/timers` */
        path: string;
        /** 這一頁另外要的翻譯（key 是語系），見 messages.mjs */
        messages: Record<string, () => Promise<{ default: Record<string, unknown> }>> | null;
        page: () => Promise<PageModule>;
        /** 由內到外，不含整站外框 */
        layouts: (() => Promise<Omit<PageModule, "default"> & { default: (props: { children: ReactNode }) => ReactNode | Promise<ReactNode> }>)[];
        loading: (() => Promise<{ default: ComponentType }>) | null;
    }
    const pages: PageEntry[];
    export default pages;
}

declare namespace React.JSX {
    interface IntrinsicElements { "page-slot": object }
}
