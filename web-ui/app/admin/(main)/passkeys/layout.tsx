import type { Metadata } from "@/types";

// page.tsx 有用 hook，不能 export metadata（會被當成載入函式），所以放這裡
export const metadata: Metadata = {
    title: "Passkey 管理",
    description: "以指紋、臉部辨識或裝置密碼登入後台",
};

export default function PasskeysLayout({ children }: { children: React.ReactNode }) {
    return children;
}
