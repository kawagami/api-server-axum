import { useState } from 'react';
import { useImageManager, type ManagedImage } from '@/hooks/useImageManager';
import usePagedList from '@/hooks/usePagedList';
import useFilterUrl from '@/hooks/useFilterUrl';
import UploadSection from '@/components/images/upload-section';
import ImageGrid from '@/components/images/image-grid';
import DeleteConfirmModal from '@/components/images/delete-confirm-modal';
import PageHeader from '@/components/admin/page-header';
import ErrorBanner, { LOAD_FAILED } from '@/components/admin/error-banner';
import PendingButton from '@/components/pending-button';
import { getImages } from '@/api/images';
import type { ImageCompressConfig } from '@/libs/image-config';
import { applyImageToSummary } from '@/libs/image-summary';
import { formatBytes } from '@/libs/format-bytes';
import type { Image, ImageSummary, PaginatedResponse } from '@/types';
import type { ImageFilter as Filter } from '@/libs/image-filter';

const URL_DEFAULTS = { status: 'all' as string };

const fetcherFor = (filter: Filter) => (page: number) =>
    getImages({ status: filter === 'all' ? undefined : filter, page });

interface Props {
    initialPage: PaginatedResponse<Image>;
    /** 首屏的分類（page.tsx 依 `?status=` 決定，initialPage 就是這一類的第一頁） */
    initialFilter: Filter;
    initialSummary: ImageSummary;
    compressConfig: ImageCompressConfig;
    canCreate: boolean;
    canDelete: boolean;
}

// 列表分頁（新到舊），頂端張數 / 容量來自後端 summary，上傳 / 刪除後就地增減
export default function ImageManager({ initialPage, initialFilter, initialSummary, compressConfig, canCreate, canDelete }: Props) {
    // 首屏由 page.tsx 依 URL 抓好，這裡只負責之後把分類寫回 URL
    const { write } = useFilterUrl(URL_DEFAULTS);
    const [filter, setFilter] = useState<Filter>(initialFilter);
    const [summary, setSummary] = useState(initialSummary);
    const [pendingDelete, setPendingDelete] = useState<ManagedImage | null>(null);
    const [deleteError, setDeleteError] = useState<string | null>(null);
    const { items: images, prependItems, removeItems, hasMore, isPending, failed, load, loadMore } = usePagedList<Image>(
        { items: initialPage.data, total: initialPage.total, fetcher: fetcherFor(initialFilter) },
        { keyOf: i => i.id },
    );

    const {
        deletingImage, selectedFiles, isUploading, uploadProgress, uploadError, uploadNotice, canUpload, copiedImage,
        fileInputRef, addFiles, imageChange, removeSelectedAt, removeSelectedImage, handleUpload, handleDelete, handleCopy,
    } = useImageManager({
        compressConfig,
        onUploaded: image => {
            setSummary(s => applyImageToSummary(s, image, 1));
            // 篩選中的分類收不到這張就不插（新圖一律 unused）
            if (filter === 'all' || filter === image.status) prependItems([image]);
        },
        onDeleted: image => {
            setSummary(s => applyImageToSummary(s, image, -1));
            removeItems(i => i.id === image.id, 1);
        },
    });

    const changeFilter = (next: Filter) => {
        if (next === filter) return;
        setFilter(next);
        write({ status: next });
        load(fetcherFor(next));
    };

    const counts: Record<Filter, number> = { all: summary.total, active: summary.active, unused: summary.unused };

    const tabs: { key: Filter; label: string }[] = [
        { key: 'all', label: '全部' },
        { key: 'active', label: '使用中' },
        { key: 'unused', label: '未使用' },
    ];

    const requestDelete = (image: ManagedImage) => {
        setDeleteError(null);
        setPendingDelete(image);
    };

    const confirmDelete = async () => {
        if (!pendingDelete) return;
        setDeleteError(null);
        const error = await handleDelete(pendingDelete);
        // 失敗時框留著、原因顯示在框裡：這頁是整頁捲動，頁首的 ErrorBanner 捲到下面就看不到
        if (error) setDeleteError(error);
        else setPendingDelete(null);
    };

    return (
        <div className="w-full flex flex-col gap-4">
            <PageHeader
                title="圖片"
                description="上傳後複製網址貼進文章；未被引用的圖片會由排程清除"
                actions={
                    <span className="text-sm text-neutral-500 dark:text-neutral-400 tabular-nums">
                        共 {summary.total} 張 · {formatBytes(summary.total_bytes)}
                        {summary.unused_bytes > 0 && `（未使用 ${formatBytes(summary.unused_bytes)}）`}
                    </span>
                }
            />
            {canCreate && <UploadSection
                fileInputRef={fileInputRef}
                selectedFiles={selectedFiles}
                isUploading={isUploading}
                uploadProgress={uploadProgress}
                uploadError={uploadError}
                uploadNotice={uploadNotice}
                canUpload={canUpload}
                onAddFiles={addFiles}
                onImageChange={imageChange}
                onRemoveSelectedAt={removeSelectedAt}
                onRemoveSelectedImage={removeSelectedImage}
                onUpload={handleUpload}
            />}

            {/* 篩選列 */}
            <div className="flex flex-wrap items-center gap-2">
                {tabs.map(tab => (
                    <button
                        key={tab.key}
                        onClick={() => changeFilter(tab.key)}
                        aria-pressed={filter === tab.key}
                        className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                            filter === tab.key
                                ? 'bg-primary-700 text-white'
                                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                        }`}
                    >
                        {tab.label} <span className="font-normal">{counts[tab.key]}</span>
                    </button>
                ))}
                <span className="ml-auto text-xs text-neutral-500 dark:text-neutral-400">「未使用」未被任何內容引用，會由排程自動清除</span>
            </div>

            <ErrorBanner message={failed ? LOAD_FAILED : null} />

            <div className={isPending ? 'opacity-60 transition-opacity' : undefined}>
                <ImageGrid
                    images={images}
                    copiedImage={copiedImage}
                    onRequestDelete={canDelete ? requestDelete : undefined}
                    onCopy={handleCopy}
                    emptyHint={filter === 'all' ? (canCreate ? '尚無圖片，拖放或點選上方區塊上傳' : '尚無圖片') : '此分類沒有圖片'}
                />
            </div>

            {hasMore && (
                <PendingButton onClick={loadMore} pending={isPending} pendingLabel="載入中…"
                    className="inline-flex items-center gap-1.5 shrink-0 self-center px-6 py-2 text-sm font-medium rounded-sm bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-300 dark:hover:bg-neutral-600 transition-colors">
                    載入更多
                </PendingButton>
            )}

            {pendingDelete && (
                <DeleteConfirmModal
                    image={pendingDelete}
                    deleting={deletingImage === pendingDelete.id}
                    error={deleteError}
                    onConfirm={confirmDelete}
                    onClose={() => setPendingDelete(null)}
                />
            )}
        </div>
    );
}
