"use client";

import AdminErrorBoundary from "@/components/admin/admin-error-boundary";

// 頁面層的錯誤：保留側欄，只換掉內容區（layout 本身掛掉由上一層 app/admin/error.tsx 接）
export default function AdminPageError({ error, retry }: { error: unknown; retry: () => void }) {
    return <AdminErrorBoundary error={error} retry={retry} />;
}
