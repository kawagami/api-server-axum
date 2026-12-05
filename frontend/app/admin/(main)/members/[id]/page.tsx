import { getMember } from "@/api/members";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { AdminTable, AdminTh, AdminTd } from "@/components/admin/table";
import PageHeader from "@/components/admin/page-header";
import { formatDateTime } from "@/libs/admin-datetime";
import { apiErrorStatus } from "@/libs/api-error";

export const metadata: Metadata = {
    title: "會員詳情",
    description: "單一會員的基本資料與 OAuth 綁定",
};

export default async function MemberDetailPage({ params }: { params: Promise<{ id: string }> }) {
    const id = Number((await params).id);
    // 查無此人後端回 404；網址 id 不是數字時 path 解析失敗回 400 —— 兩者都是壞連結，給 404 頁
    const member = await getMember(id).catch((e: unknown) => {
        const status = apiErrorStatus(e);
        if (status === 400 || status === 404) notFound();
        throw e;
    });

    return (
        <div className="w-full max-w-2xl">
            <div className="bg-white dark:bg-neutral-900 shadow-lg rounded-lg p-4 sm:p-6 space-y-4">
                <div className="flex items-center gap-4">
                    {member.avatar_url ? (
                        // OAuth 頭像是外部網址（Google 等），next/image 的 remotePatterns 只放 media.kawa.homes，
                        // 走 next/image 會被最佳化端點擋成 400 → 破圖（2026-12-05 巡檢）。比照前台用原生 img
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={member.avatar_url}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="size-16 shrink-0 rounded-full object-cover"
                        />
                    ) : (
                        <div className="size-16 shrink-0 rounded-full bg-neutral-200 dark:bg-neutral-700 flex items-center justify-center text-neutral-500 dark:text-neutral-400 text-xl font-bold">
                            {member.name.charAt(0).toUpperCase()}
                        </div>
                    )}
                    {/* 詳情頁的標題就是會員名稱（麵包屑已標示所在位置），但 h1 規格仍走 PageHeader 單一來源 */}
                    <PageHeader title={member.name} description={`ID：${member.id}`} />
                </div>

                <div className="overflow-x-auto">
                    <AdminTable>
                        <tbody>
                            <tr>
                                <AdminTh className="bg-neutral-100 dark:bg-neutral-800 w-1/3">Email</AdminTh>
                                <AdminTd className="break-all">{member.email ?? '—'}</AdminTd>
                            </tr>
                            <tr>
                                <AdminTh className="bg-neutral-100 dark:bg-neutral-800">註冊時間</AdminTh>
                                <AdminTd>{formatDateTime(member.created_at)}</AdminTd>
                            </tr>
                            <tr>
                                <AdminTh className="bg-neutral-100 dark:bg-neutral-800">OAuth 綁定</AdminTh>
                                <AdminTd>
                                    <div className="flex gap-2 flex-wrap">
                                        {member.providers.length > 0 ? member.providers.map(p => (
                                            <span key={p} className="px-2 py-1 bg-primary-100 dark:bg-primary-900 text-primary-800 dark:text-primary-200 rounded-sm text-sm font-medium">
                                                {p}
                                            </span>
                                        )) : <span className="text-neutral-500 dark:text-neutral-400">—</span>}
                                    </div>
                                </AdminTd>
                            </tr>
                        </tbody>
                    </AdminTable>
                </div>
            </div>
        </div>
    );
}
