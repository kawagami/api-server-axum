import { useState, useEffect, useRef } from "react";
import { getAuditLogs } from "@/api/logs";
import ErrorBanner, { LOAD_FAILED } from "@/components/admin/error-banner";
import PageHeader from "@/components/admin/page-header";
import { AdminTable, AdminHeadRow, AdminRow, AdminTh, AdminTd, AdminEmptyRow } from "@/components/admin/table";
import AdminTableContainer from "@/components/admin/admin-table-container";
import usePagedList from "@/hooks/usePagedList";
import usePolling from "@/hooks/usePolling";
import useFilterUrl from "@/hooks/useFilterUrl";
import type { AuditActorType, AuditLog, HttpMethod } from "@/types";
import { METHOD_BADGE, httpStatusBadgeClass } from "@/libs/badge-styles";
import { formatDateTimeSeconds } from "@/libs/admin-datetime";
import { ADMIN_FILTER_INPUT } from "@/libs/input-styles";
import PendingButton from "@/components/pending-button";

const LIMIT = 100;
const REFRESH_MS = 1_800_000;

interface Filters {
    actor: string;
    /** 空字串（預設）＝只看寫入：讀取與自動續期佔絕大多數，全列的話找不到誰改了什麼 */
    method: HttpMethod | 'ALL' | '';
    path: string;
    from: string;
    to: string;
    actor_type: AuditActorType | '';
}

const defaultFilters: Filters = { actor: '', method: '', path: '', from: '', to: '', actor_type: '' };

// datetime-local 是無時區的本地時間字串（2026-07-27T10:30），後端要 RFC3339；
// 必須在瀏覽器轉才吃得到使用者當地時區，不能交給後端換算
function toIso(local: string): string | undefined {
    if (!local) return undefined;
    const t = new Date(local).getTime();
    return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

function toQuery(f: Filters) {
    return {
        ...f,
        method: f.method === 'ALL' ? undefined : f.method,
        writes_only: f.method === '',
        from: toIso(f.from),
        to: toIso(f.to),
    };
}

// 反向：ISO → datetime-local 輸入框吃的本地時間字串（給 ?from=&to= 帶入用，如 /admin/metrics 選區跳來）
function toLocalInput(iso: string | null | undefined): string {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function MethodBadge({ method }: { method: string }) {
    return (
        <span className={`px-2 py-0.5 rounded-sm text-xs font-semibold ${METHOD_BADGE[method] ?? 'bg-neutral-100 dark:bg-neutral-700 text-neutral-600 dark:text-neutral-400'}`}>
            {method}
        </span>
    );
}

export default function AuditLogsClient() {
    const { items: logs, prependItems, total, hasMore, isPending, failed, load, loadMore } =
        usePagedList<AuditLog>(undefined, { keyOf: l => l.id });
    const { initial, write } = useFilterUrl(defaultFilters);
    // 條件全部可從 URL 帶入（供 /admin/metrics 選區跳轉、重新整理、貼連結）；只在首次渲染讀一次。
    // from / to 在 URL 上是 ISO，輸入框吃的是 datetime-local，兩邊各自轉換
    const [filters, setFilters] = useState<Filters>(() => ({
        ...initial,
        from: toLocalInput(initial.from),
        to: toLocalInput(initial.to),
    }));
    const [appliedFilters, setAppliedFilters] = useState<Filters>(filters);

    /** 寫回 URL：from / to 一律存 ISO（與 metrics 面板產生的連結同一種格式） */
    const writeUrl = (f: Filters) =>
        write({ ...f, from: toIso(f.from) ?? '', to: toIso(f.to) ?? '' });

    const logsRef = useRef<AuditLog[]>([]);
    const appliedFiltersRef = useRef<Filters>(filters);

    useEffect(() => { logsRef.current = logs; }, [logs]);
    useEffect(() => { appliedFiltersRef.current = appliedFilters; }, [appliedFilters]);

    useEffect(() => {
        const initial = toQuery(appliedFiltersRef.current);
        load(page => getAuditLogs({ ...initial, page, per_page: LIMIT }));
    }, [load]);

    // 半小時補一次新紀錄（分頁在背景時不打，切回來若已過期就補一次）
    usePolling(() => {
        void (async () => {
            try {
                const fresh = await getAuditLogs({ ...toQuery(appliedFiltersRef.current), page: 1, per_page: LIMIT });
                const existingIds = new Set(logsRef.current.map(l => l.id));
                const newEntries = fresh.data.filter(l => !existingIds.has(l.id));
                if (newEntries.length > 0) prependItems(newEntries);
            } catch { /* silent */ }
        })();
    }, REFRESH_MS);

    function handleSearch() {
        if (isPending) return;
        setAppliedFilters(filters);
        writeUrl(filters);
        const query = toQuery(filters);
        load(page => getAuditLogs({ ...query, page, per_page: LIMIT }));
    }

    function handleReset() {
        setFilters(defaultFilters);
        setAppliedFilters(defaultFilters);
        writeUrl(defaultFilters);
        const query = toQuery(defaultFilters);
        load(page => getAuditLogs({ ...query, page, per_page: LIMIT }));
    }

    function handleLoadMore() {
        if (isPending) return;
        loadMore();
    }


    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex min-h-0 flex-1 flex-col gap-4">
                {/* 筆數比照系統日誌放進 description：只有「載入更多」的話看不出符合條件的共有幾筆 */}
                <PageHeader
                    title="操作紀錄"
                    description={`後台 API 的寫入與讀取紀錄，以及會員的寫入操作・共 ${total} 筆，已載入 ${logs.length} 筆`}
                />

                {/* Filter bar */}
                <div className="flex flex-wrap gap-2 items-end bg-neutral-50 dark:bg-neutral-800/50 rounded-lg p-3 border border-neutral-200 dark:border-neutral-700">
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">身分</span>
                        <select
                            value={filters.actor_type}
                            onChange={e => setFilters(f => ({ ...f, actor_type: e.target.value as AuditActorType | '' }))}
                            className={ADMIN_FILTER_INPUT}
                        >
                            <option value="">全部</option>
                            <option value="admin">管理員</option>
                            <option value="member">會員</option>
                        </select>
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">操作者</span>
                        <input
                            type="text"
                            value={filters.actor}
                            onChange={e => setFilters(f => ({ ...f, actor: e.target.value }))}
                            onKeyDown={e => e.key === 'Enter' && handleSearch()}
                            placeholder="管理員顯示名 / member#1"
                            className={`${ADMIN_FILTER_INPUT} w-48`}
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">方法</span>
                        <select
                            value={filters.method}
                            onChange={e => setFilters(f => ({ ...f, method: e.target.value as Filters['method'] }))}
                            className={ADMIN_FILTER_INPUT}
                        >
                            <option value="">只看寫入</option>
                            <option value="ALL">全部（含讀取）</option>
                            {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as HttpMethod[]).map(m => (
                                <option key={m} value={m}>{m}</option>
                            ))}
                        </select>
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">路徑</span>
                        <input
                            type="text"
                            value={filters.path}
                            onChange={e => setFilters(f => ({ ...f, path: e.target.value }))}
                            onKeyDown={e => e.key === 'Enter' && handleSearch()}
                            placeholder="/images"
                            className={`${ADMIN_FILTER_INPUT} w-36`}
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">起始時間</span>
                        <input
                            type="datetime-local"
                            value={filters.from}
                            onChange={e => setFilters(f => ({ ...f, from: e.target.value }))}
                            className={ADMIN_FILTER_INPUT}
                        />
                    </label>
                    <label className="flex flex-col gap-1">
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">結束時間</span>
                        <input
                            type="datetime-local"
                            value={filters.to}
                            onChange={e => setFilters(f => ({ ...f, to: e.target.value }))}
                            className={ADMIN_FILTER_INPUT}
                        />
                    </label>
                    <div className="flex gap-2">
                        <button
                            onClick={handleSearch}
                            disabled={isPending}
                            className="px-4 py-1.5 text-sm font-medium rounded-sm bg-primary-700 hover:bg-primary-800 text-white disabled:opacity-50 transition-colors"
                        >
                            搜尋
                        </button>
                        <button
                            onClick={handleReset}
                            disabled={isPending}
                            className="px-4 py-1.5 text-sm font-medium rounded-sm bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-600 disabled:opacity-50 transition-colors"
                        >
                            重設
                        </button>
                    </div>
                </div>

                <ErrorBanner message={failed ? LOAD_FAILED : null} />

                <div className={`flex min-h-0 flex-1 flex-col transition-opacity ${isPending ? 'opacity-60' : ''}`}>
                    <AdminTableContainer stickyHead fill>
                        {/* table-fixed：auto layout 下路徑欄被 break 掉的字元拉到 1 字寬，
                            而 Query 的長字串不可斷、反過來把寬度全吃走，連狀態欄都被推出右邊。
                            固定配寬讓路徑吃剩餘空間，Query 截斷後靠 title 看全文。 */}
                        {/* 手機（< md）收掉時間與方法兩欄：方法 badge 併到路徑前、時間放路徑下方。
                            min-w-3xl 只在 md 以上套用，否則手機只看得到時間和方法 */}
                        <AdminTable className="text-sm table-fixed md:min-w-3xl">
                            <thead>
                                <AdminHeadRow>
                                    <AdminTh className="col-datetime hidden md:table-cell">時間</AdminTh>
                                    <AdminTh className="w-[13em] hidden xl:table-cell">操作者</AdminTh>
                                    <AdminTh className="col-badge hidden md:table-cell">方法</AdminTh>
                                    <AdminTh>路徑</AdminTh>
                                    <AdminTh className="w-[18em] hidden 2xl:table-cell">Query</AdminTh>
                                    <AdminTh className="col-badge">狀態</AdminTh>
                                </AdminHeadRow>
                            </thead>
                            <tbody>
                                {logs.length === 0 ? (
                                    <AdminEmptyRow colSpan={6}>
                                        {isPending ? '載入中…' : '目前沒有符合條件的紀錄'}
                                    </AdminEmptyRow>
                                ) : (
                                    logs.map(log => (
                                        <AdminRow key={log.id}>
                                            <AdminTd className="text-neutral-500 dark:text-neutral-400 text-xs whitespace-nowrap hidden md:table-cell">
                                                {formatDateTimeSeconds(log.created_at)}
                                            </AdminTd>
                                            <AdminTd className="text-xs font-mono truncate hidden xl:table-cell" title={log.actor}>
                                                {/* 會員與管理員混在同一張表，身分要一眼分得出來 */}
                                                {log.actor_type === 'member' && (
                                                    <span className="mr-1 px-1.5 py-0.5 rounded-sm text-[10px] font-semibold bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300">
                                                        會員
                                                    </span>
                                                )}
                                                {log.actor}
                                            </AdminTd>
                                            <AdminTd className="hidden md:table-cell">
                                                <MethodBadge method={log.method} />
                                            </AdminTd>
                                            <AdminTd className="font-mono text-xs wrap-break-word" title={log.path}>
                                                <span className="md:hidden mr-1.5"><MethodBadge method={log.method} /></span>
                                                {log.path}
                                                <span className="md:hidden block font-sans text-neutral-500 dark:text-neutral-400">
                                                    <span className="whitespace-nowrap">{formatDateTimeSeconds(log.created_at)}</span> · {log.actor}
                                                </span>
                                            </AdminTd>
                                            <AdminTd
                                                title={log.query ?? undefined}
                                                className="text-neutral-500 dark:text-neutral-400 font-mono text-xs truncate hidden 2xl:table-cell"
                                            >
                                                {log.query ?? '—'}
                                            </AdminTd>
                                            <AdminTd>
                                                <span className={`px-2 py-0.5 rounded-sm text-xs font-semibold ${httpStatusBadgeClass(log.status_code)}`}>
                                                    {log.status_code}
                                                </span>
                                            </AdminTd>
                                        </AdminRow>
                                    ))
                                )}
                            </tbody>
                        </AdminTable>
                    </AdminTableContainer>
                </div>

                {hasMore && (
                    <div className="flex shrink-0 justify-center">
                        <PendingButton
                            onClick={handleLoadMore}
                            className="inline-flex items-center gap-1.5 px-6 py-2 bg-neutral-800 dark:bg-neutral-200 text-white dark:text-neutral-900 rounded-sm hover:bg-neutral-700 dark:hover:bg-neutral-300 disabled:opacity-50 text-sm font-medium transition-colors"
                            pending={isPending}
                            pendingLabel="載入中…"
                        >
                            載入更多
                        </PendingButton>
                    </div>
                )}
            </div>
        </div>
    );
}
