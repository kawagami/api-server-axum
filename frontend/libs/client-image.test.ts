import { describe, expect, it, vi } from 'vitest';
import { compressAndUploadEach, type PreparedImage } from './client-image';
import { MAX_UPLOAD_FILE_BYTES } from './upload-limits';

const file = (name: string, bytes = 1) => new File([new Uint8Array(bytes)], name);
const passthrough = (f: File): Promise<PreparedImage> => Promise.resolve({ file: f, compressFailed: false });

function run(files: File[], upload: (f: File) => Promise<string>, prepare = passthrough) {
    const uploaded: [string, number][] = [];
    const report = compressAndUploadEach(files, {
        upload,
        onProgress: () => {},
        onUploaded: (r, i) => uploaded.push([r, i]),
        prepare,
        retryDelaysMs: [0, 0],
    });
    return { report, uploaded };
}

describe('compressAndUploadEach', () => {
    it('一張失敗不中斷，後面照傳，失敗的帶原因回報', async () => {
        const files = [file('a'), file('b'), file('c')];
        const upload = vi.fn(async (f: File) => {
            if (f.name === 'b') throw Object.assign(new Error('bad'), { source: 'server', status: 400, serverMessage: '不是有效的圖片' });
            return f.name;
        });
        const { report, uploaded } = run(files, upload);
        const { failures, uncompressed } = await report;
        expect(uploaded).toEqual([['a', 0], ['c', 2]]);
        expect(failures).toEqual([{ index: 1, file: files[1], message: '不是有效的圖片' }]);
        expect(uncompressed).toBe(0);
        expect(upload).toHaveBeenCalledTimes(3); // 4xx 不重試
    });

    it('網路失敗自動重試，成功就不算失敗', async () => {
        let calls = 0;
        const upload = vi.fn(async (f: File) => {
            if (f.name === 'a' && calls++ < 2) throw new TypeError('Failed to fetch');
            return f.name;
        });
        const { report, uploaded } = run([file('a'), file('b')], upload);
        expect((await report).failures).toEqual([]);
        expect(uploaded).toEqual([['a', 0], ['b', 1]]);
        expect(upload).toHaveBeenCalledTimes(4);
    });

    it('逾時：剩下的不再送（Server Action 佇列被卡住的那個佔著）', async () => {
        const files = [file('a'), file('b'), file('c')];
        const upload = vi.fn(async () => {
            throw Object.assign(new Error('upload timeout'), { mark: 'upload-timeout' });
        });
        const { failures } = await run(files, upload).report;
        expect(upload).toHaveBeenCalledTimes(1);
        expect(failures.map(f => f.index)).toEqual([0, 1, 2]);
        expect(failures[0].message).toBe('上傳逾時（網路可能中斷）');
        expect(failures[1].message).toBe('前一張上傳逾時，這張沒有送出');
    });

    it('壓縮失敗改傳原檔：成功的計入 uncompressed；原檔超限則不送並說明', async () => {
        const big = file('big.jpg', MAX_UPLOAD_FILE_BYTES + 1);
        const files = [file('a.jpg'), big];
        const prepare = (f: File) => Promise.resolve({ file: f, compressFailed: true });
        const upload = vi.fn(async (f: File) => f.name);
        const { failures, uncompressed } = await run(files, upload, prepare).report;
        expect(upload).toHaveBeenCalledTimes(1);
        expect(uncompressed).toBe(1);
        expect(failures).toHaveLength(1);
        expect(failures[0].file).toBe(big);
        expect(failures[0].message).toMatch(/^壓縮失敗且原檔過大：big\.jpg/);
    });

    it('失敗回報的是原始檔（重試時會重新壓縮），不是壓縮後的', async () => {
        const original = file('a.jpg');
        const compressed = file('a.webp');
        const upload = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
        const { failures } = await run([original], upload, () => Promise.resolve({ file: compressed, compressFailed: false })).report;
        expect(upload).toHaveBeenCalledWith(compressed);
        expect(failures[0].file).toBe(original);
    });

    it('401 導頁要往外丟，不當成失敗', async () => {
        const upload = vi.fn(async () => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/login' }); });
        await expect(run([file('a'), file('b')], upload).report).rejects.toThrow('NEXT_REDIRECT');
        expect(upload).toHaveBeenCalledTimes(1);
    });
});
