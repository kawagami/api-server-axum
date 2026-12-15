import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { routing } from "@/i18n/routing";
import { getBlogs } from "@/api/blogs";
import { getPublicSettings } from "@/api/settings";
import { getChangelogRepo } from "@/api/github";
import { resolveEnabledFeatures, isFeatureEnabled } from "@/libs/enabled-features";
import { isPathEnabled } from "@/libs/feature-routes";
import { TOOLS, GAMES } from "@/libs/site-nav";

/** = 後端 MAX_PER_PAGE */
const SITEMAP_BLOG_PAGE_SIZE = 200;
/** 翻頁保險絲：total 異常時不至於無限打後端（200 × 50 = 10,000 篇） */
const SITEMAP_MAX_BLOG_PAGES = 50;

const BASE = "https://kawa.homes";

// 需登入的會員頁（portfolio / dashboard / profile）不進 sitemap。
// 功能開關由 libs/feature-routes.ts 依路徑判斷（與 proxy 回 404 的規則同一份）——
// 不要在這裡各自標 feature：漏標的話功能關掉時 sitemap 仍列出會 404 的頁
const CORE_PATHS: { path: string; priority: number }[] = [
    { path: "", priority: 1 },
    { path: "/blogs", priority: 0.9 },
    { path: "/about", priority: 0.6 },
    { path: "/tools", priority: 0.7 },
    { path: "/games", priority: 0.7 },
    { path: "/vocab", priority: 0.6 },
    { path: "/vocab-ja", priority: 0.6 },
    { path: "/contact", priority: 0.4 },
];

/** 一個路徑 × 各語系（預設全部；文章只列有翻譯的），彼此互為 alternates（hreflang 也一併給搜尋引擎） */
function entry(
    path: string,
    priority: number,
    lastModified?: string | Date,
    locales: readonly string[] = routing.locales,
): MetadataRoute.Sitemap {
    return locales.map((locale) => ({
        url: `${BASE}/${locale}${path}`,
        lastModified,
        priority,
        alternates: {
            languages: Object.fromEntries(
                locales.map((l) => [l, `${BASE}/${l}${path}`]),
            ),
        },
    }));
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    // 有人請求才產生，不要在 build 時預渲染：CI build image 時連不到後端，文章清單會被下面的 catch 略過，
    // 那份沒有文章的 sitemap 就跟著 image 上線，到 revalidate 才補回來。
    // 後端負擔由各 fetch 自己的 Data Cache 擋（不用 force-dynamic，免得動到那些快取設定）
    await connection();

    // instance 功能開關關掉的頁面會 404，不該出現在 sitemap
    const enabled = await getPublicSettings()
        .then((s) => resolveEnabledFeatures(s.enabled_features))
        .catch(() => null);

    const staticPaths = [
        ...CORE_PATHS,
        ...TOOLS.map((t) => ({ path: t.href, priority: 0.5 })),
        ...GAMES.map((g) => ({ path: g.href, priority: 0.5 })),
    ].filter(({ path }) => isPathEnabled(path || "/", enabled));

    const entries = staticPaths.flatMap(({ path, priority }) => entry(path, priority));

    // /changelog 的開關是 GITHUB_REPO（不是 enabled_features），沒設 repo 時整頁 404
    if (await getChangelogRepo()) entries.push(...entry("/changelog", 0.5));

    // 文章清單：API 掛掉時只是少了動態項目，不該讓整份 sitemap（與 build）失敗
    if (isFeatureEnabled(enabled, "blog")) {
        try {
            // 後端 per_page 上限 200（structs/pagination.rs 的 MAX_PER_PAGE），要多少就得翻頁 ——
            // 一次要超過上限會被夾成 200，第 201 篇起就靜默從 sitemap 消失。
            // 中途失敗時已抓到的頁照樣收進去
            for (let page = 1, seen = 0; page <= SITEMAP_MAX_BLOG_PAGES; page++) {
                const { data: blogs, total } = await getBlogs({ page, per_page: SITEMAP_BLOG_PAGE_SIZE });
                entries.push(
                    ...blogs.flatMap((blog) =>
                        entry(`/blogs/${blog.id}`, 0.8, blog.updated_at ?? blog.created_at ?? undefined, blog.locales),
                    ),
                );
                seen += blogs.length;
                if (blogs.length < SITEMAP_BLOG_PAGE_SIZE || seen >= total) break;
            }
        } catch {
            // 靜默略過：靜態路徑仍會產出
        }
    }

    return entries;
}
