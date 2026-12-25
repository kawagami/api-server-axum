import type { Metadata } from "@/types";

// page.tsx 有用 hook，不能 export metadata（會被當成載入函式），所以放這裡
export const metadata: Metadata = {
    title: "登入",
    description: "後台管理員登入",
};

export default function AdminLoginLayout({ children }: { children: React.ReactNode }) {
    return children;
}
