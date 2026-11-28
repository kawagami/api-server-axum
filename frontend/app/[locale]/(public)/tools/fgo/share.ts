// 分享連結：把規劃器狀態放進網址 hash（`#p=<格式>.<base64url>`），不經過後端、也不會出現在 server log。
// 格式 1 = deflate-raw 壓縮（CompressionStream），0 = 未壓縮（瀏覽器不支援壓縮時的退路）。
// 解碼端一律不信任：解壓有大小上限，內容再交給 parsePlanner 逐欄驗證。

import { parsePlanner, type PlannerState } from "./planner-model";

export const SHARE_PARAM = "p";
/** 解壓後上限：正常狀態 JSON 只有幾 KB，超過就是壞資料或壓縮炸彈 */
const MAX_DECODED = 64 * 1024;

function toBase64Url(bytes: Uint8Array): string {
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

async function readCapped(stream: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array> {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > max) {
            await reader.cancel();
            throw new Error("share payload too large");
        }
        chunks.push(value);
    }
    const out = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) {
        out.set(c, off);
        off += c.length;
    }
    return out;
}

const canCompress = () => typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";

export async function encodePlanner(state: PlannerState): Promise<string> {
    const json = new TextEncoder().encode(JSON.stringify(state));
    if (!canCompress()) return `0.${toBase64Url(json)}`;
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return `1.${toBase64Url(await readCapped(stream, MAX_DECODED))}`;
}

/** 壞掉、太大或格式不認得都回 null */
export async function decodePlanner(payload: string): Promise<PlannerState | null> {
    try {
        const dot = payload.indexOf(".");
        if (dot < 0 || payload.length > MAX_DECODED) return null;
        const format = payload.slice(0, dot);
        const bytes = fromBase64Url(payload.slice(dot + 1));
        let json: Uint8Array;
        if (format === "0") {
            if (bytes.length > MAX_DECODED) return null;
            json = bytes;
        } else if (format === "1" && canCompress()) {
            json = await readCapped(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")), MAX_DECODED);
        } else {
            return null;
        }
        return parsePlanner(new TextDecoder().decode(json));
    } catch {
        return null;
    }
}

/** 從 location.hash 取出分享內容；沒有就回 null */
export function readShareHash(hash: string): string | null {
    const params = new URLSearchParams(hash.replace(/^#/, ""));
    return params.get(SHARE_PARAM);
}
