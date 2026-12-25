import AdminStatusView from "@/components/admin/admin-status-view";

/** 後台頁面載入失敗時的畫面（rust-frontend/web/main.tsx 使用）。`retry` 會重新抓資料再重繪 */
export default function AdminErrorBoundary({
    retry,
    fullscreen = false,
}: {
    retry: () => void;
    fullscreen?: boolean;
}) {
    return (
        <AdminStatusView
            code="500"
            title="頁面載入失敗"
            description="後端可能暫時無法連線，請稍後再試。"
            fullscreen={fullscreen}
            actions={
                <button
                    type="button"
                    onClick={() => retry()}
                    className="rounded-lg bg-primary-700 px-4 py-2 text-sm text-white transition-colors hover:bg-primary-800"
                >
                    重試
                </button>
            }
        />
    );
}
