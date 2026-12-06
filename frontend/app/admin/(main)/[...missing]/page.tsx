import { notFound } from "next/navigation";
import type { Metadata } from "next";

// 巢狀的 not-found.tsx 不吃 metadata（只有根層支援），分頁標題在這裡給
export const metadata: Metadata = { title: "找不到頁面" };

// 打錯的後台網址：沒有這一支的話不符合任何路由，Next 直接用 app/not-found.tsx（前台樣式、沒側欄）。
// 代價是 HTTP 狀態變 200（(main)/loading.tsx 讓整段先串流，見 ARCHITECTURE 的 soft 404 說明）；
// 後台需登入、robots 也擋掉 /admin，狀態碼不影響收錄，換得的是留在後台版面裡
export default function AdminMissingPage() {
    notFound();
}
