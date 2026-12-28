import { useState, useRef } from 'react';
import { deleteImage } from '@/api/images.actions';
import { callAction } from '@/libs/api-error';
import { DELETE_FAILED } from '@/components/admin/error-banner';
import { summarizeUpload, type UploadProgress } from '@/libs/upload-limits';
import { compressAndUploadEach } from '@/libs/client-image';
import { uploadImageFile } from '@/libs/upload-image';
import { DEFAULT_IMAGE_COMPRESS, type ImageCompressConfig } from '@/libs/image-config';
import type { Image } from '@/types';

export type ManagedImage = Pick<Image, 'id' | 'url' | 'status' | 'blur_data_url' | 'width' | 'height' | 'size_bytes'>;

/**
 * 上傳 / 刪除 / 複製的流程狀態。列表本身不在這裡：分頁清單與頂端統計由呼叫端持有，
 * 成功時經 `onUploaded` / `onDeleted` 通知它就地更新。
 */
export const useImageManager = ({
    compressConfig = DEFAULT_IMAGE_COMPRESS,
    onUploaded,
    onDeleted,
}: {
    compressConfig?: ImageCompressConfig;
    onUploaded: (image: Image) => void;
    onDeleted: (image: ManagedImage) => void;
}) => {
    const [deletingImage, setDeletingImage] = useState<number | null>(null);
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
    const [isUploading, setIsUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [uploadNotice, setUploadNotice] = useState<string | null>(null);
    const [copiedImage, setCopiedImage] = useState<string | null>(null);

    const fileInputRef = useRef<HTMLInputElement>(null);

    // 追加選取(拖放與點選共用),只收圖片、以 name+size+lastModified 去重
    const addFiles = (files: File[]) => {
        const imgs = files.filter(f => f.type.startsWith('image/'));
        if (!imgs.length) return;
        const key = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;
        setSelectedFiles(prev => {
            const seen = new Set(prev.map(key));
            return [...prev, ...imgs.filter(f => !seen.has(key(f)))];
        });
        setUploadError(null);
        setUploadNotice(null);
    };

    const imageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files?.length) addFiles(Array.from(e.target.files));
        // 清空 input value,讓再次選到同一檔也能觸發 change
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const removeSelectedAt = (index: number) => {
        setSelectedFiles(prev => prev.filter((_, i) => i !== index));
        setUploadError(null);
        setUploadNotice(null);
    };

    const removeSelectedImage = () => {
        setSelectedFiles([]);
        setUploadError(null);
        setUploadNotice(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleUpload = async () => {
        if (!selectedFiles.length || isUploading) return;
        setIsUploading(true);
        setUploadError(null);
        setUploadNotice(null);
        try {
            // 一張一請求逐張上傳(邊傳邊壓下一張):part 數最少(避 WAF 誤殺)、後端單張處理遠低於 30 秒逾時。
            // 一張失敗不中斷整批；成功的移出選取，結束後選取區只剩失敗的，再按上傳即重試那幾張
            const report = await compressAndUploadEach(selectedFiles, {
                upload: uploadImageFile,
                onProgress: setUploadProgress,
                onUploaded: (image, i) => {
                    onUploaded(image);
                    const original = selectedFiles[i];
                    setSelectedFiles((prev) => prev.filter(f => f !== original));
                },
                config: compressConfig,
            });
            const { error, notice } = summarizeUpload(report, selectedFiles.length);
            setUploadError(error);
            setUploadNotice(notice);
            if (fileInputRef.current) fileInputRef.current.value = '';
        } finally {
            // 沒有 catch：失敗都收在 report 裡；401 由 libs/backend.ts 直接離開頁面，不會丟錯
            setIsUploading(false);
            setUploadProgress(null);
        }
    };

    /** 回失敗原因（成功回 null），由呼叫端顯示在確認框裡 */
    const handleDelete = async (image: ManagedImage): Promise<string | null> => {
        setDeletingImage(image.id);
        const res = await callAction(() => deleteImage(image.id));
        setDeletingImage(null);
        // 失敗就留在列表上（例如非擁有者的 404），不要讓畫面以為已刪除
        if (!res.ok) return res.message ?? DELETE_FAILED;
        onDeleted(image);
        return null;
    };

    const handleCopy = async (url: string) => {
        try {
            await navigator.clipboard.writeText(url);
            setCopiedImage(url);
            setTimeout(() => setCopiedImage(null), 2000);
        } catch (err) {
            console.error('Copy error:', err);
        }
    };

    return {
        deletingImage,
        selectedFiles,
        isUploading,
        uploadProgress,
        uploadError,
        uploadNotice,
        canUpload: selectedFiles.length > 0,
        copiedImage,
        fileInputRef,
        addFiles,
        imageChange,
        removeSelectedAt,
        removeSelectedImage,
        handleUpload,
        handleDelete,
        handleCopy,
    };
};
