import { uploadImage } from '@/api/images.actions';
import { unwrapUpload, withUploadTimeout } from '@/libs/upload-limits';
import type { Image } from '@/types';

/**
 * 上傳單張圖片：失敗結果轉回錯誤、加上整體逾時。
 * 給 `compressAndUploadEach` 的 `upload` 用 —— 與純函式的 `upload-limits` / `client-image`
 * 分開放，那兩支才能單獨在 vitest 測。
 */
export function uploadImageFile(file: File): Promise<Image> {
    const formData = new FormData();
    formData.append('file', file);
    return withUploadTimeout(unwrapUpload(uploadImage(formData)));
}
