import ScopedMessages from "@/components/i18n/scoped-messages";

// 補回本頁 client 元件用的 i18n namespace（見 libs/i18n-scopes.ts）
export default function Layout({ children }: { children: React.ReactNode }) {
    return <ScopedMessages segment="games/western-chess">{children}</ScopedMessages>;
}
