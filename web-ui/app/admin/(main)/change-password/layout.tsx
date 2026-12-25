import type { Metadata } from "@/types";

// page.tsx 有用 hook，不能 export metadata（會被當成載入函式），所以放這裡
export const metadata: Metadata = {
    title: "修改密碼",
    description: "變更後台管理員密碼",
};

export default function ChangePasswordLayout({ children }: { children: React.ReactNode }) {
    return children;
}
