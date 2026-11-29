import { describe, expect, it, vi } from 'vitest';
import {
    isRetryableUploadError, summarizeUpload, unwrapUpload, uploadErrorMessage, uploadProgressLabel, withRetry,
} from './upload-limits';

const serverFailure = (status?: number, message?: string) =>
    unwrapUpload(Promise.resolve({ ok: false as const, status, message })).catch((e: unknown) => e);

describe('isRetryableUploadError', () => {
    it('action 呼叫本身丟錯（網路）要重試', () => {
        expect(isRetryableUploadError(new TypeError('Failed to fetch'))).toBe(true);
    });

    it('後端 5xx 或連不上後端要重試，4xx 不重試', async () => {
        expect(isRetryableUploadError(await serverFailure(502))).toBe(true);
        expect(isRetryableUploadError(await serverFailure(undefined))).toBe(true);
        expect(isRetryableUploadError(await serverFailure(400, '不是有效的圖片'))).toBe(false);
        expect(isRetryableUploadError(await serverFailure(413))).toBe(false);
    });

    it('逾時、送出前就擋下、導頁都不重試', () => {
        expect(isRetryableUploadError(Object.assign(new Error('upload timeout'), { mark: 'upload-timeout' }))).toBe(false);
        expect(isRetryableUploadError(Object.assign(new Error('x'), { userMessage: '太大' }))).toBe(false);
        expect(isRetryableUploadError(Object.assign(new Error('x'), { digest: 'NEXT_REDIRECT;replace;/login' }))).toBe(false);
    });
});

describe('uploadErrorMessage', () => {
    it('網路失敗帶原始訊息，和伺服器回的失敗分開', async () => {
        expect(uploadErrorMessage(new TypeError('Failed to fetch'))).toBe('連線中斷，沒送到伺服器：Failed to fetch');
        expect(uploadErrorMessage(await serverFailure(400, '圖片像素過大'))).toBe('圖片像素過大');
        expect(uploadErrorMessage(await serverFailure(413))).toBe('超過伺服器的大小限制');
        expect(uploadErrorMessage(await serverFailure(500))).toBe('伺服器錯誤（HTTP 500）');
        expect(uploadErrorMessage(await serverFailure(undefined))).toBe('伺服器暫時連不上後端');
    });
});

describe('withRetry', () => {
    it('可重試的錯誤重試到成功，並回報第幾次', async () => {
        const fn = vi.fn()
            .mockRejectedValueOnce(new TypeError('a'))
            .mockRejectedValueOnce(new TypeError('b'))
            .mockResolvedValue('ok');
        const onRetry = vi.fn();
        await expect(withRetry(fn, () => true, [0, 0], onRetry)).resolves.toBe('ok');
        expect(fn).toHaveBeenCalledTimes(3);
        expect(onRetry.mock.calls.map(c => c[0])).toEqual([1, 2]);
    });

    it('次數用完丟最後一個錯誤', async () => {
        const fn = vi.fn().mockRejectedValueOnce(new Error('1')).mockRejectedValue(new Error('2'));
        await expect(withRetry(fn, () => true, [0])).rejects.toThrow('2');
        expect(fn).toHaveBeenCalledTimes(2);
    });

    it('不可重試的錯誤立刻丟出', async () => {
        const fn = vi.fn().mockRejectedValue(new Error('bad'));
        await expect(withRetry(fn, () => false, [0, 0])).rejects.toThrow('bad');
        expect(fn).toHaveBeenCalledTimes(1);
    });
});

describe('summarizeUpload', () => {
    const file = (name: string) => new File(['x'], name);

    it('全部成功、沒有改傳原檔：兩行都沒有', () => {
        expect(summarizeUpload({ failures: [], uncompressed: 0 }, 3)).toEqual({ error: null, notice: null });
    });

    it('列出失敗張數與前三張原因，改傳原檔另起一行', () => {
        const failures = ['a', 'b', 'c', 'd'].map((n, index) => ({ index, file: file(`${n}.jpg`), message: '連線中斷' }));
        const { error, notice } = summarizeUpload({ failures, uncompressed: 2 }, 10);
        expect(error).toBe('4/10 張上傳失敗：a.jpg（連線中斷）、b.jpg（連線中斷）、c.jpg（連線中斷） 等 4 張');
        expect(notice).toContain('2 張在瀏覽器壓縮失敗');
    });
});

describe('uploadProgressLabel', () => {
    it('重試中要顯示第幾次', () => {
        expect(uploadProgressLabel({ phase: 'upload', current: 3, total: 8, retry: 1 })).toBe('上傳中 (3/8)，重試 1...');
        expect(uploadProgressLabel({ phase: 'upload', current: 1, total: 1 })).toBe('上傳中...');
    });
});
