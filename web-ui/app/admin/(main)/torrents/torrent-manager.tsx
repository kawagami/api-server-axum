import { useState } from "react";
import { Link } from "@/runtime/router";
import { Check, ChevronLeft, ChevronRight, Copy, Download, Loader2, Play, RotateCcw, Trash2 } from "lucide-react";
import { AdminEmptyRow, AdminHeadRow, AdminRow, AdminTable, AdminTd, AdminTh } from "@/components/admin/table";
import { createTorrentDownloadLinks, deleteTorrent, retryTorrent } from "@/api/torrents.actions";
import { callAction } from "@/libs/api-error";
import StorageBars from "./storage-bars";
import AddTorrentForm from "./add-torrent-form";
import FileDownloadModal, { displayName } from "./file-download-modal";
import VideoPlayerModal, { isVideoFile } from "./video-player-modal";
import { useTorrentLive } from "./useTorrentLive";
import { TORRENT_STATUS_BADGE, TORRENT_STATUS_LABEL } from "@/libs/badge-styles";
import { formatBytes } from "@/libs/format-bytes";
import { formatDateTime, formatElapsed } from "@/libs/admin-datetime";
import ErrorBanner from "@/components/admin/error-banner";
import AdminTableContainer from "@/components/admin/admin-table-container";
import ConfirmDialog from "@/components/confirm-dialog";
import type { Torrent, TorrentFile, TorrentStorage } from "@/types";

interface Props {
    initialTorrents: Torrent[];
    initialTotal: number;
    initialStorage: TorrentStorage | null;
    status: string;
    page: number;
    perPage: number;
    canCreate: boolean;
    canDelete: boolean;
}

function buildHref(status: string, page: number) {
    const params = new URLSearchParams();
    if (status) params.append("status", status);
    if (page > 1) params.append("page", String(page));
    const qs = params.toString();
    return `/admin/torrents${qs ? `?${qs}` : ""}`;
}

const pageBtnClass = "flex items-center gap-1 px-3 py-1.5 rounded-sm border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-sm transition-colors";
const pageBtnDisabledClass = "flex items-center gap-1 px-3 py-1.5 rounded-sm border border-neutral-200 dark:border-neutral-700 text-neutral-300 dark:text-neutral-600 text-sm cursor-not-allowed";

export default function TorrentManager({ initialTorrents, initialTotal, initialStorage, status, page, perPage, canCreate, canDelete }: Props) {
    const { torrents, total, storage, liveMap, refresh } = useTorrentLive({
        initialTorrents,
        initialTotal,
        initialStorage,
        status,
        page,
        perPage,
    });

    const [busyId, setBusyId] = useState<number | null>(null);
    const [modalTorrent, setModalTorrent] = useState<Torrent | null>(null);
    const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const [playing, setPlaying] = useState<{ torrentId: number; file: TorrentFile } | null>(null);
    // 操作失敗一律顯示在頁面上的 ErrorBanner，不用 window.alert
    const [actionError, setActionError] = useState<string | null>(null);
    // 原生 confirm() 換成後台確認框（瀏覽器停用對話框時 confirm 直接回 false，按了沒反應）
    const [deleteTarget, setDeleteTarget] = useState<Torrent | null>(null);

    // 點擊當下才產生連結（效期以回應的 expires_at 為準，後端 torrent_link_ttl_minutes 可調）
    const fetchLink = async (torrentId: number, fileIndex: number): Promise<string | null> => {
        setActionError(null);
        const result = await callAction(() => createTorrentDownloadLinks(torrentId));
        if (!result.ok) {
            setActionError(`產生下載連結失敗：${result.message ?? "請稍後再試"}`);
            return null;
        }
        const link = result.data.find((l) => l.file_index === fileIndex) ?? result.data[0];
        return link?.url ?? null;
    };

    // 大檔走瀏覽器原生下載，不用 fetch + blob
    const downloadFile = async (torrentId: number, fileIndex: number) => {
        if (downloadingKey) return;
        setDownloadingKey(`${torrentId}:${fileIndex}`);
        const url = await fetchLink(torrentId, fileIndex);
        setDownloadingKey(null);
        if (!url) return;
        const a = document.createElement("a");
        a.href = url;
        a.click();
    };

    // 複製連結給外部下載器（aria2 / IDM）用 — 一樣現換新 token
    const copyLink = async (torrentId: number, fileIndex: number) => {
        const key = `${torrentId}:${fileIndex}`;
        if (downloadingKey) return;
        setDownloadingKey(key);
        const url = await fetchLink(torrentId, fileIndex);
        setDownloadingKey(null);
        if (!url) return;
        await navigator.clipboard.writeText(url);
        setCopiedKey(key);
        setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1500);
    };

    const handleDownload = (t: Torrent) => {
        if (t.files && t.files.length > 1) {
            setModalTorrent(t);
        } else {
            downloadFile(t.id, t.files?.[0]?.index ?? 0);
        }
    };

    const handleRetry = async (t: Torrent) => {
        if (busyId) return;
        setActionError(null);
        setBusyId(t.id);
        const result = await callAction(() => retryTorrent(t.id));
        setBusyId(null);
        if (!result.ok) setActionError(`重試失敗：${result.message ?? "請稍後再試"}`);
        refresh();
    };

    const handleDelete = async (t: Torrent) => {
        if (busyId) return;
        setActionError(null);
        setBusyId(t.id);
        const result = await callAction(() => deleteTorrent(t.id));
        setBusyId(null);
        setDeleteTarget(null);
        if (!result.ok) setActionError(`刪除失敗：${result.message ?? "請稍後再試"}`);
        refresh();
    };

    const offset = (page - 1) * perPage;
    const hasPrev = page > 1;
    const hasNext = offset + perPage < total;

    return (
        <div className="flex min-h-0 flex-1 flex-col gap-4">
            <StorageBars storage={storage} />
            {canCreate && <AddTorrentForm onAdded={refresh} />}
            <ErrorBanner message={actionError} />

            <AdminTableContainer stickyHead fill>
                <AdminTable>
                    <thead>
                        <AdminHeadRow>
                            <AdminTh>名稱</AdminTh>
                            <AdminTh>狀態</AdminTh>
                            <AdminTh>大小</AdminTh>
                            <AdminTh className="min-w-44">進度</AdminTh>
                            {/* 1280 寬時七欄超出內容區、操作欄被切掉：建立時間在 2xl 以下併進名稱欄第二行 */}
                            <AdminTh className="hidden 2xl:table-cell">建立時間</AdminTh>
                            <AdminTh>完成時間</AdminTh>
                            <AdminTh>操作</AdminTh>
                        </AdminHeadRow>
                    </thead>
                    <tbody>
                        {torrents.length === 0 && (
                            <AdminEmptyRow colSpan={7}>目前沒有任務</AdminEmptyRow>
                        )}
                        {torrents.map((t) => {
                            const live = liveMap[t.id];
                            const isBusy = busyId === t.id;
                            return (
                                <AdminRow key={t.id}>
                                    <AdminTd className="max-w-xs">
                                        <span className="block truncate text-sm" title={t.name ?? t.magnet_uri}>
                                            {displayName(t)}
                                        </span>
                                        <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                                            {t.created_by}
                                            <span className="2xl:hidden"> · {formatDateTime(t.created_at)}</span>
                                        </span>
                                    </AdminTd>
                                    <AdminTd>
                                        <span
                                            className={`inline-block whitespace-nowrap px-2 py-0.5 rounded-sm text-xs font-medium ${TORRENT_STATUS_BADGE[t.status]}`}
                                            title={t.error ?? undefined}
                                        >
                                            {TORRENT_STATUS_LABEL[t.status] ?? t.status}
                                        </span>
                                    </AdminTd>
                                    <AdminTd className="whitespace-nowrap text-sm">
                                        {formatBytes(live?.total_bytes ?? t.total_size)}
                                    </AdminTd>
                                    <AdminTd>
                                        {t.status === "downloading" && live ? (
                                            <div className="flex flex-col gap-1">
                                                <div className="h-2 rounded-full bg-neutral-200 dark:bg-neutral-700 overflow-hidden">
                                                    <div
                                                        className="h-full bg-primary-500 rounded-full transition-[width]"
                                                        style={{ width: `${live.progress}%` }}
                                                    />
                                                </div>
                                                <span className="text-xs text-neutral-500 dark:text-neutral-400">
                                                    {live.progress.toFixed(2)}% · {live.down_speed} · {live.peers} peers
                                                </span>
                                            </div>
                                        ) : t.status === "completed" ? (
                                            <span className="text-sm text-green-700 dark:text-green-400">100%</span>
                                        ) : t.status === "failed" ? (
                                            <span className="block text-xs text-red-600 dark:text-red-400 truncate max-w-44" title={t.error ?? undefined}>
                                                {t.error ?? "失敗"}
                                            </span>
                                        ) : t.error ? (
                                            // pending 帶 error = 這輪找不到 peers、排隊等下一輪重試（不是失敗，不上紅色）
                                            <span
                                                className="block text-xs text-neutral-500 dark:text-neutral-400 truncate max-w-44"
                                                title={t.error}
                                            >
                                                {t.error}
                                            </span>
                                        ) : (
                                            <span className="text-sm text-neutral-500 dark:text-neutral-400">—</span>
                                        )}
                                    </AdminTd>
                                    <AdminTd className="hidden 2xl:table-cell whitespace-nowrap text-sm">
                                        {formatDateTime(t.created_at)}
                                    </AdminTd>
                                    <AdminTd className="whitespace-nowrap text-sm">
                                        {t.completed_at ? (
                                            <>
                                                <span className="block">{formatDateTime(t.completed_at)}</span>
                                                {/* 耗時 = 開始下載 → 完成（不含排隊與 metadata 解析）；舊資料沒有 started_at 退回 created_at */}
                                                <span
                                                    className="block text-xs text-neutral-500 dark:text-neutral-400"
                                                    title={`建立至完成共 ${formatElapsed(t.created_at, t.completed_at)}`}
                                                >
                                                    耗時 {formatElapsed(t.started_at ?? t.created_at, t.completed_at)}
                                                </span>
                                            </>
                                        ) : (
                                            <span className="text-neutral-500 dark:text-neutral-400">—</span>
                                        )}
                                    </AdminTd>
                                    <AdminTd>
                                        <div className="flex items-center gap-2">
                                            {t.status === "completed" && (
                                                <button
                                                    onClick={() => handleDownload(t)}
                                                    disabled={downloadingKey !== null}
                                                    className="p-2 rounded-sm text-primary-700 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/30 transition-colors disabled:opacity-50"
                                                    title="下載"
                                                    aria-label={`下載「${displayName(t)}」`}
                                                >
                                                    {downloadingKey?.startsWith(`${t.id}:`) && !modalTorrent
                                                        ? <Loader2 className="w-4 h-4 animate-spin" />
                                                        : <Download className="w-4 h-4" />}
                                                </button>
                                            )}
                                            {t.status === "completed" && t.files?.length === 1 && isVideoFile(t.files[0].path) && (
                                                <button
                                                    onClick={() => setPlaying({ torrentId: t.id, file: t.files![0] })}
                                                    className="p-2 rounded-sm text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                                                    title="線上播放"
                                                    aria-label={`線上播放「${displayName(t)}」`}
                                                >
                                                    <Play className="w-4 h-4" />
                                                </button>
                                            )}
                                            {t.status === "completed" && !(t.files && t.files.length > 1) && (
                                                <button
                                                    onClick={() => copyLink(t.id, t.files?.[0]?.index ?? 0)}
                                                    disabled={downloadingKey !== null}
                                                    className="p-2 rounded-sm text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors disabled:opacity-50"
                                                    title="複製下載連結"
                                                    aria-label={`複製下載連結「${displayName(t)}」`}
                                                >
                                                    {copiedKey === `${t.id}:${t.files?.[0]?.index ?? 0}`
                                                        ? <Check className="w-4 h-4 text-green-700 dark:text-green-400" />
                                                        : <Copy className="w-4 h-4" />}
                                                </button>
                                            )}
                                            {canCreate && t.status === "failed" && (
                                                <button
                                                    onClick={() => handleRetry(t)}
                                                    disabled={isBusy}
                                                    className="p-2 rounded-sm text-yellow-700 dark:text-yellow-400 hover:bg-yellow-50 dark:hover:bg-yellow-900/30 transition-colors disabled:opacity-50"
                                                    title={`重試${t.error ? `（${t.error}）` : ""}`}
                                                >
                                                    {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                                                </button>
                                            )}
                                            {canDelete && <button
                                                onClick={() => setDeleteTarget(t)}
                                                disabled={isBusy}
                                                className="p-2 rounded-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors disabled:opacity-50"
                                                title="刪除"
                                                aria-label={`刪除「${displayName(t)}」`}
                                            >
                                                {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                                            </button>}
                                        </div>
                                    </AdminTd>
                                </AdminRow>
                            );
                        })}
                    </tbody>
                </AdminTable>
            </AdminTableContainer>

            <div className="flex items-center justify-between">
                <span className="text-sm text-neutral-500 dark:text-neutral-400">
                    {total > 0 ? `${offset + 1}–${Math.min(offset + perPage, total)} / ${total}` : "0 / 0"}
                </span>
                <div className="flex gap-2">
                    {hasPrev ? (
                        <Link href={buildHref(status, page - 1)} className={pageBtnClass}>
                            <ChevronLeft className="w-4 h-4" /> 上一頁
                        </Link>
                    ) : (
                        <span className={pageBtnDisabledClass}>
                            <ChevronLeft className="w-4 h-4" /> 上一頁
                        </span>
                    )}
                    {hasNext ? (
                        <Link href={buildHref(status, page + 1)} className={pageBtnClass}>
                            下一頁 <ChevronRight className="w-4 h-4" />
                        </Link>
                    ) : (
                        <span className={pageBtnDisabledClass}>
                            下一頁 <ChevronRight className="w-4 h-4" />
                        </span>
                    )}
                </div>
            </div>

            {/* 播放時先收起檔案清單（不疊兩層 dialog：Esc 會一次關兩個、body 捲動鎖還原順序也會錯），
                關掉播放器後清單回來 */}
            {modalTorrent && !playing && (
                <FileDownloadModal
                    torrent={modalTorrent}
                    downloadingKey={downloadingKey}
                    copiedKey={copiedKey}
                    onClose={() => setModalTorrent(null)}
                    onDownload={downloadFile}
                    onCopy={copyLink}
                    onPlay={(torrentId, file) => setPlaying({ torrentId, file })}
                />
            )}

            {deleteTarget && (
                <ConfirmDialog
                    title="刪除 Torrent"
                    confirmLabel="刪除"
                    busy={busyId === deleteTarget.id}
                    onConfirm={() => handleDelete(deleteTarget)}
                    onClose={() => setDeleteTarget(null)}
                >
                    確定刪除「<strong className="break-all text-neutral-900 dark:text-neutral-100">{displayName(deleteTarget)}</strong>」？
                    伺服器上已下載的檔案會一併刪除，此操作無法復原。
                </ConfirmDialog>
            )}

            {playing && (
                <VideoPlayerModal
                    torrentId={playing.torrentId}
                    file={playing.file}
                    onClose={() => setPlaying(null)}
                />
            )}
        </div>
    );
}
