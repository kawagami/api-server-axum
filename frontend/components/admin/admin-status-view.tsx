import Link from "next/link";

/**
 * 後台的錯誤頁 / 404 共用外觀（`app/admin/error.tsx`、`app/admin/(main)/error.tsx`、`app/admin/(main)/not-found.tsx`）。
 * 後台以前完全沒有 error boundary：任何一頁打 API 失敗就掉到 Next 內建的英文「This page couldn't load」，
 * 404 則落到前台的 404（沒側欄、「回首頁」把人帶去前台）。
 * fullscreen：layout 本身就掛了（拿不到管理員 / 公開設定）時沒有側欄可依附，要自己撐滿畫面置中。
 */
export default function AdminStatusView({
    code,
    title,
    description,
    detail,
    actions,
    fullscreen = false,
}: {
    code: string;
    title: string;
    description: string;
    /** 小字補充（例如錯誤代碼，供對照伺服器日誌） */
    detail?: React.ReactNode;
    /** 主要動作（重試等），「回後台首頁」固定附在後面 */
    actions?: React.ReactNode;
    fullscreen?: boolean;
}) {
    const body = (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-neutral-200 bg-white px-6 py-10 text-center shadow-sm dark:border-neutral-700 dark:bg-neutral-900">
            <p className="text-5xl font-bold text-neutral-300 dark:text-neutral-600" aria-hidden="true">{code}</p>
            <div>
                <h1 className="text-xl font-semibold text-neutral-800 dark:text-neutral-100">{title}</h1>
                <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{description}</p>
                {detail && <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{detail}</p>}
            </div>
            <div className="flex flex-wrap justify-center gap-3">
                {actions}
                <Link
                    href="/admin"
                    className="rounded-lg border border-neutral-300 px-4 py-2 text-sm text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                    回後台首頁
                </Link>
            </div>
        </div>
    );

    if (!fullscreen) return <div className="w-full max-w-lg self-center pt-8">{body}</div>;
    return (
        <main className="flex min-h-screen w-full items-center justify-center p-4">
            <div className="w-full max-w-lg">{body}</div>
        </main>
    );
}
