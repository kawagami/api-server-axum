"use client";

import AdminStatusView from "@/components/admin/admin-status-view";

/**
 * 後台兩層 error.tsx 的共用內容。
 * 用 `retry`（Next 16.4：重新抓資料再重繪）而不是 `reset`（只重繪、不重抓）：
 * 後台的錯誤幾乎都是 server component 打 API 失敗，只重繪會原地再丟同一個錯誤。
 * 錯誤代碼是 Next 產生的 digest，伺服器日誌會印同一串，可拿來對照（production 不會把 message 傳到瀏覽器）。
 */
export default function AdminErrorBoundary({
    error,
    retry,
    fullscreen = false,
}: {
    error: unknown;
    retry: () => void;
    fullscreen?: boolean;
}) {
    const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

    return (
        <AdminStatusView
            code="500"
            title="頁面載入失敗"
            description="後端可能暫時無法連線，請稍後再試。"
            detail={digest ? <>錯誤代碼（對照伺服器日誌用）：<code className="font-mono">{digest}</code></> : undefined}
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
