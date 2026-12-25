import { getMembers } from "@/api/members";
import { Link } from "@/runtime/router";
import type { Metadata } from "@/types";
import AdminTableContainer from "@/components/admin/admin-table-container";
import PageHeader from "@/components/admin/page-header";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import { formatDateTime } from "@/libs/admin-datetime";

export const metadata: Metadata = {
    title: "會員列表",
    description: "OAuth 註冊的前台會員",
};

export default async function MembersPage() {
    const { data: members, total } = await getMembers();

    return (
        <div className="w-full flex min-h-0 flex-1 flex-col gap-4">
            {/* 後端一次最多回 200 筆（前端還沒有分頁）：超過時要講清楚只列了最新的那些，不然看起來像少人 */}
            <PageHeader
                title="會員列表"
                description={members.length < total ? `共 ${total} 位會員，列出最新 ${members.length} 位` : `共 ${total} 位會員`}
            />
            {/* 手機版藏 ID 與 Email（點名稱進詳情頁看得到），不藏的話 Email 被不換行的註冊時間擠成一字母一行 */}
            <AdminTableContainer stickyHead fill>
                <AdminTable>
                    <thead>
                        <AdminHeadRow>
                            <AdminTh className="hidden sm:table-cell">ID</AdminTh>
                            <AdminTh>名稱</AdminTh>
                            <AdminTh className="hidden sm:table-cell">Email</AdminTh>
                            <AdminTh>註冊時間</AdminTh>
                        </AdminHeadRow>
                    </thead>
                    <tbody>
                        {members.length === 0 ? (
                            <AdminEmptyRow colSpan={4}>目前沒有會員</AdminEmptyRow>
                        ) : (
                            members.map(member => (
                                <AdminRow key={member.id}>
                                    <AdminTd className="text-xs hidden sm:table-cell">
                                        <Link href={`/admin/members/${member.id}`} className="text-primary-700 dark:text-primary-400 hover:underline">
                                            {member.id}
                                        </Link>
                                    </AdminTd>
                                    <AdminTd>
                                        <Link href={`/admin/members/${member.id}`} className="break-all hover:underline">
                                            {member.name}
                                        </Link>
                                    </AdminTd>
                                    <AdminTd className="hidden sm:table-cell break-all">{member.email ?? '—'}</AdminTd>
                                    <AdminTd className="text-sm whitespace-nowrap">
                                        {formatDateTime(member.created_at)}
                                    </AdminTd>
                                </AdminRow>
                            ))
                        )}
                    </tbody>
                </AdminTable>
            </AdminTableContainer>
        </div>
    );
}
