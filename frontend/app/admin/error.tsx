"use client";

import AdminErrorBoundary from "@/components/admin/admin-error-boundary";

// (main)/layout.tsx 自己打 API（目前管理員、公開設定），失敗時同層的 (main)/error.tsx 包不到 layout，
// 由這一層接：沒有側欄可依附，全螢幕置中
export default function AdminLayoutError({ error, retry }: { error: unknown; retry: () => void }) {
    return <AdminErrorBoundary error={error} retry={retry} fullscreen />;
}
