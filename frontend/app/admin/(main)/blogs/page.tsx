import { Suspense } from 'react';
import type { Metadata } from '@/types';
import { getAdminBlogTagCounts, getBlogTags } from '@/api/blogs';
import BlogsClient from './blogs-client';
import { SKELETON_HEADERS } from './skeleton-headers';
import { ListTableSkeleton } from '@/components/loading/table-skeleton';
import { requirePermission, getCurrentAdmin } from "@/libs/admin-permissions";
import { nameTags } from "@/libs/blog-tags";

export const metadata: Metadata = {
    title: "文章",
    description: "部落格文章與標籤管理",
};

export default async function BlogsPage() {
    await requirePermission("blog:read");
    const [{ permissions, is_super_admin }, allTags, counts] = await Promise.all([
        getCurrentAdmin(),
        getBlogTags(),
        getAdminBlogTagCounts(),
    ]);
    // 清單顯示名稱、篩選下拉、管理面板共用。篇數為全站統計（含隱藏的文章），多到少；沒有文章在用的排最後（0 篇）
    const countOf = new Map(counts.map((c) => [c.tag, c.count]));
    const tags = allTags
        .map((tag) => ({
            ...tag,
            name: nameTags([tag.slug], allTags, "zh-TW")[0].name,
            count: countOf.get(tag.slug) ?? 0,
        }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-TW"));

    // 外層 padding 與寬度由 admin layout 給，這裡不要再包一層 padding / 底色。
    // BlogsClient 讀 useSearchParams（?q=&tag=&sort=）當初始條件，需要 Suspense 邊界
    return (
        <Suspense fallback={<ListTableSkeleton headers={SKELETON_HEADERS} rows={10} />}>
            <BlogsClient
                tags={tags}
                // 沒權限就不要給按了才 403 的按鈕：建立／存檔／隱藏要 blog:update，刪文要 blog:delete，標籤只有 super_admin 能改
                canUpdate={permissions.includes("blog:update")}
                canDelete={permissions.includes("blog:delete")}
                canManageTags={is_super_admin}
            />
        </Suspense>
    );
}
