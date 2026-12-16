"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, ChevronDown, ChevronUp, ExternalLink, Loader2, Plus, Search } from "lucide-react";
import { postTorrent } from "@/api/torrents.actions";
import { searchTorrents } from "@/libs/admin-queries";
import { callAction, apiErrorMessage } from "@/libs/api-error";
import { AdminEmptyRow, AdminHeadRow, AdminRow, AdminTable, AdminTd, AdminTh } from "@/components/admin/table";
import AdminTableContainer from "@/components/admin/admin-table-container";
import ErrorBanner from "@/components/admin/error-banner";
import PageHeader from "@/components/admin/page-header";
import useFilterUrl from "@/hooks/useFilterUrl";
import { ADMIN_FILTER_INPUT } from "@/libs/input-styles";
import { formatBytes } from "@/libs/format-bytes";
import { formatDateTime } from "@/libs/admin-datetime";
import { addErrorMessage } from "../add-torrent-form";
import { extractProductCode } from "./product-code";
import type { TorrentSearchResult } from "@/types";

// 與後端 services/torrents/search.rs 的 CATEGORIES 白名單一致
const CATEGORIES: { value: string; label: string }[] = [
    { value: "0_0", label: "全部分類" },
    { value: "1_0", label: "Art（全部）" },
    { value: "1_1", label: "Art - Anime" },
    { value: "1_2", label: "Art - Doujinshi" },
    { value: "1_3", label: "Art - Games" },
    { value: "1_4", label: "Art - Manga" },
    { value: "1_5", label: "Art - Pictures" },
    { value: "2_0", label: "Real Life（全部）" },
    { value: "2_1", label: "Real Life - Photobooks and Pictures" },
    { value: "2_2", label: "Real Life - Videos" },
];

const FILTERS = [
    { value: "0", label: "不過濾" },
    { value: "1", label: "排除 Remake" },
    { value: "2", label: "僅 Trusted" },
];

interface Filters {
    q: string;
    c: string;
    f: string;
}

const defaultFilters: Filters = { q: "", c: "0_0", f: "0" };

type SortKey = "published" | "seeders" | "size" | "downloads";

const SORT_VALUE: Record<SortKey, (r: TorrentSearchResult) => number> = {
    published: r => (r.published_at ? Date.parse(r.published_at) : 0),
    seeders: r => r.seeders,
    size: r => r.size_bytes,
    downloads: r => r.downloads,
};

type Sort = { key: SortKey; desc: boolean };

function SortTh({ k, sort, onToggle, children, className = "" }: {
    k: SortKey;
    sort: Sort;
    onToggle: (k: SortKey) => void;
    children: React.ReactNode;
    className?: string;
}) {
    const active = sort.key === k;
    return (
        <AdminTh className={`px-3 py-2 whitespace-nowrap ${className}`} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
            <button type="button" onClick={() => onToggle(k)} className="inline-flex items-center gap-1 hover:text-primary-700 dark:hover:text-primary-400">
                {children}
                {active && (sort.desc ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />)}
            </button>
        </AdminTh>
    );
}

/** 每列的加入狀態；`error` 帶給人看的原因 */
type RowState = { kind: "adding" } | { kind: "added" } | { kind: "error"; message: string };

export default function TorrentSearch({ canCreate }: { canCreate: boolean }) {
    const { initial, write } = useFilterUrl(defaultFilters);
    const [filters, setFilters] = useState<Filters>(initial);
    const [results, setResults] = useState<TorrentSearchResult[] | null>(null);
    const [loading, setLoading] = useState(() => initial.q.trim() !== "");
    const [error, setError] = useState<string | null>(null);
    const [sort, setSort] = useState<Sort>({ key: "published", desc: true });
    const [rows, setRows] = useState<Record<string, RowState>>({});
    const [copiedHash, setCopiedHash] = useState<string | null>(null);
    // 連續查詢時只採用最後一次的結果（先送出的請求可能比較晚回來）
    const requestSeq = useRef(0);

    /** 只在 await 之後碰 state —— 初次查詢由 effect 呼叫，loading 初值已是 true */
    async function fetchResults(f: Filters, q: string) {
        const seq = ++requestSeq.current;
        try {
            const data = await searchTorrents({ q, c: f.c, f: Number(f.f) });
            if (seq !== requestSeq.current) return;
            setResults(data);
            setRows({});
            setError(null);
        } catch (e) {
            if (seq !== requestSeq.current) return;
            setError(apiErrorMessage(e, "搜尋失敗，請稍後再試"));
        } finally {
            if (seq === requestSeq.current) setLoading(false);
        }
    }

    function search(f: Filters) {
        const q = f.q.trim();
        if (!q) return;
        write({ ...f, q });
        setLoading(true);
        setError(null);
        fetchResults(f, q);
    }

    // 從 URL 帶關鍵字進來（重新整理 / 貼連結）就直接查
    useEffect(() => {
        const q = initial.q.trim();
        // fetchResults 只在 await 之後 setState，規則分辨不出來
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (q) fetchResults(initial, q);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const sorted = useMemo(() => {
        if (!results) return null;
        const value = SORT_VALUE[sort.key];
        return [...results].sort((a, b) => (sort.desc ? value(b) - value(a) : value(a) - value(b)));
    }, [results, sort]);

    function toggleSort(key: SortKey) {
        setSort(s => (s.key === key ? { key, desc: !s.desc } : { key, desc: true }));
    }

    /** 只複製番號；標題裡抽不到番號才複製整個標題 */
    async function copyCode(r: TorrentSearchResult) {
        try {
            await navigator.clipboard.writeText(extractProductCode(r.title) ?? r.title);
        } catch {
            return; // 非 HTTPS 或使用者拒絕剪貼簿權限：不顯示「已複製」，看得出沒成功
        }
        setCopiedHash(r.info_hash);
        setTimeout(() => setCopiedHash(h => (h === r.info_hash ? null : h)), 1500);
    }

    async function add(r: TorrentSearchResult) {
        if (rows[r.info_hash]?.kind === "adding") return;
        setRows(prev => ({ ...prev, [r.info_hash]: { kind: "adding" } }));
        const result = await callAction(() => postTorrent(r.magnet_uri));
        // 409 = 已在下載清單裡，對使用者來說結果一樣
        const next: RowState = result.ok || result.status === 409
            ? { kind: "added" }
            : { kind: "error", message: addErrorMessage(result.status, result.message) };
        setRows(prev => ({ ...prev, [r.info_hash]: next }));
    }

    return (
        <div className="w-full flex min-h-0 flex-1 flex-col gap-4">
            <PageHeader
                title="Torrent 搜尋"
                description="代查 sukebei.nyaa.si；來源只回最新 75 筆，排序只在這 75 筆內做，找不到請把關鍵字下得更精確"
                actions={
                    <Link
                        href="/admin/torrents"
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-sm text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors"
                    >
                        <ArrowLeft className="w-4 h-4" /> 下載清單
                    </Link>
                }
            />

            <form
                onSubmit={e => { e.preventDefault(); search(filters); }}
                className="flex flex-wrap gap-2 items-end bg-neutral-50 dark:bg-neutral-800/50 rounded-lg p-3 border border-neutral-200 dark:border-neutral-700"
            >
                <div className="flex flex-col gap-1 flex-1 min-w-48">
                    <label htmlFor="torrent-q" className="text-xs text-neutral-500 dark:text-neutral-400">關鍵字</label>
                    <input
                        id="torrent-q"
                        type="search"
                        value={filters.q}
                        onChange={e => setFilters(f => ({ ...f, q: e.target.value }))}
                        maxLength={200}
                        className={ADMIN_FILTER_INPUT}
                    />
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="torrent-c" className="text-xs text-neutral-500 dark:text-neutral-400">分類</label>
                    <select id="torrent-c" value={filters.c} onChange={e => setFilters(f => ({ ...f, c: e.target.value }))} className={ADMIN_FILTER_INPUT}>
                        {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                </div>
                <div className="flex flex-col gap-1">
                    <label htmlFor="torrent-f" className="text-xs text-neutral-500 dark:text-neutral-400">過濾</label>
                    <select id="torrent-f" value={filters.f} onChange={e => setFilters(f => ({ ...f, f: e.target.value }))} className={ADMIN_FILTER_INPUT}>
                        {FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                </div>
                <button
                    type="submit"
                    disabled={loading || !filters.q.trim()}
                    className="flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium rounded-sm bg-primary-700 hover:bg-primary-800 text-white disabled:opacity-50 transition-colors"
                >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    搜尋
                </button>
            </form>

            <ErrorBanner message={error} />

            {sorted && (
                <AdminTableContainer fill stickyHead>
                    <AdminTable className="text-sm">
                        <thead>
                            <AdminHeadRow>
                                <AdminTh className="px-3 py-2">名稱</AdminTh>
                                <AdminTh className="hidden lg:table-cell px-3 py-2 whitespace-nowrap">分類</AdminTh>
                                <SortTh k="size" sort={sort} onToggle={toggleSort}>大小</SortTh>
                                <SortTh k="seeders" sort={sort} onToggle={toggleSort}>做種 / 下載中</SortTh>
                                <SortTh k="downloads" sort={sort} onToggle={toggleSort} className="hidden md:table-cell">完成數</SortTh>
                                <SortTh k="published" sort={sort} onToggle={toggleSort} className="hidden md:table-cell">發布時間</SortTh>
                                {canCreate && <AdminTh className="px-3 py-2">操作</AdminTh>}
                            </AdminHeadRow>
                        </thead>
                        <tbody>
                            {sorted.length === 0 && <AdminEmptyRow colSpan={canCreate ? 7 : 6}>沒有符合的結果</AdminEmptyRow>}
                            {sorted.map(r => {
                                const row = rows[r.info_hash];
                                const code = extractProductCode(r.title);
                                return (
                                    <AdminRow key={r.info_hash} tone={r.remake ? "bg-red-50/60 dark:bg-red-900/10" : undefined}>
                                        <AdminTd className="px-3 py-2 min-w-64">
                                            <div className="flex items-start gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => copyCode(r)}
                                                    title={r.title}
                                                    aria-label={code ? `複製番號 ${code}（${r.title}）` : `複製標題「${r.title}」`}
                                                    className="inline-flex items-start gap-1 text-left break-all hover:text-primary-700 dark:hover:text-primary-400 transition-colors"
                                                >
                                                    {r.trusted && (
                                                        <span className="shrink-0 mt-0.5 px-1.5 rounded-sm text-xs bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-400">Trusted</span>
                                                    )}
                                                    <span className="line-clamp-3">{r.title}</span>
                                                </button>
                                                {copiedHash === r.info_hash && (
                                                    <span role="status" className="shrink-0 mt-0.5 inline-flex items-center gap-0.5 whitespace-nowrap text-xs text-green-700 dark:text-green-400">
                                                        <Check className="w-3.5 h-3.5" aria-hidden /> 已複製{code ? ` ${code}` : "標題"}
                                                    </span>
                                                )}
                                                <a
                                                    href={r.view_url}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    title="在 sukebei 開啟"
                                                    aria-label={`在 sukebei 開啟「${r.title}」`}
                                                    className="shrink-0 -m-1 p-1 rounded-sm text-neutral-400 hover:text-primary-700 dark:hover:text-primary-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                                                >
                                                    <ExternalLink className="w-3.5 h-3.5" />
                                                </a>
                                            </div>
                                            {row?.kind === "error" && (
                                                <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{row.message}</p>
                                            )}
                                        </AdminTd>
                                        <AdminTd className="hidden lg:table-cell px-3 py-2 whitespace-nowrap text-neutral-600 dark:text-neutral-400">{r.category}</AdminTd>
                                        <AdminTd className="px-3 py-2 whitespace-nowrap">{formatBytes(r.size_bytes)}</AdminTd>
                                        <AdminTd className="px-3 py-2 whitespace-nowrap tabular-nums">
                                            <span className="text-green-700 dark:text-green-400">{r.seeders}</span>
                                            {" / "}
                                            <span className="text-red-600 dark:text-red-400">{r.leechers}</span>
                                        </AdminTd>
                                        <AdminTd className="hidden md:table-cell px-3 py-2 whitespace-nowrap tabular-nums">{r.downloads}</AdminTd>
                                        <AdminTd className="hidden md:table-cell px-3 py-2 whitespace-nowrap">
                                            {r.published_at ? formatDateTime(r.published_at) : "—"}
                                        </AdminTd>
                                        {canCreate && (
                                            <AdminTd className="px-3 py-2">
                                                <button
                                                    type="button"
                                                    onClick={() => add(r)}
                                                    disabled={row?.kind === "adding" || row?.kind === "added"}
                                                    className="flex items-center gap-1 px-2.5 py-1 rounded-sm whitespace-nowrap text-primary-700 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/30 transition-colors disabled:cursor-default disabled:hover:bg-transparent"
                                                    aria-label={`加入下載「${r.title}」`}
                                                >
                                                    {row?.kind === "adding" ? <Loader2 className="w-4 h-4 animate-spin" />
                                                        : row?.kind === "added" ? <Check className="w-4 h-4 text-green-700 dark:text-green-400" />
                                                            : <Plus className="w-4 h-4" />}
                                                    {row?.kind === "added" ? "已加入" : "下載"}
                                                </button>
                                            </AdminTd>
                                        )}
                                    </AdminRow>
                                );
                            })}
                        </tbody>
                    </AdminTable>
                </AdminTableContainer>
            )}
        </div>
    );
}
