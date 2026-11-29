import { useState, useRef } from 'react';
import { deleteImage } from '@/api/images';
import { summarizeUpload, type UploadProgress } from '@/libs/upload-limits';
import { compressAndUploadEach } from '@/libs/client-image';
import { uploadImageFile } from '@/libs/upload-image';
import { DEFAULT_IMAGE_COMPRESS, type ImageCompressConfig } from '@/libs/image-config';
import type { Image } from '@/types';

export type ManagedImage = Pick<Image, 'id' | 'url' | 'status' | 'blur_data_url' | 'width' | 'height' | 'size_bytes'>;

// 初始列表與上傳回應共用，欄位只在這裡挑一次
const toManagedImage = ({ id, url, status, blur_data_url, width, height, size_bytes }: Image): ManagedImage =>
    ({ id, url, status, blur_data_url, width, height, size_bytes });

export const useImageManager = (
    initialImages: Image[],
    compressConfig: ImageCompressConfig = DEFAULT_IMAGE_COMPRESS,
) => {
    const [images, setImages] = useState<ManagedImage[]>(() => initialImages.map(toManagedImage));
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
                    setImages((prev) => [...prev, toManagedImage(image)]);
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
            // 沒有 catch：失敗都收在 report 裡，會丟出來的只剩 401 導頁，要讓它傳上去生效
            setIsUploading(false);
            setUploadProgress(null);
        }
    };

    const handleDelete = async (id: number) => {
        setDeletingImage(id);
        try {
            const res = await deleteImage(id);
            if (!res.ok) {
                // 失敗就留在列表上（例如非擁有者的 404），不要讓畫面以為已刪除
                console.error('Delete error:', res.status, res.message);
                return;
            }
            setImages((prev) => prev.filter((img) => img.id !== id));
        } catch (err) {
            console.error('Delete error:', err);
        } finally {
            setDeletingImage(null);
        }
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
        images,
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
