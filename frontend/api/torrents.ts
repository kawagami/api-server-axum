"use server";

import { adminApi, path } from "@/libs/backend";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { Torrent, TorrentPaginatedResponse, TorrentDownloadLink, TorrentSearchParams, TorrentSearchResult, TorrentStorage } from "@/types";

export async function getTorrents(
    status: string | null = null,
    page = 1,
    perPage = 50,
): Promise<TorrentPaginatedResponse> {
    return adminApi.get("/admin/torrents", { query: { status, page, per_page: perPage } });
}

export async function getTorrentStorage(): Promise<TorrentStorage> {
    return adminApi.get("/admin/torrents/storage");
}

// 詳情：進行中任務帶 live 即時進度（列表 API 不帶），頁面掛載時用來補回進度
export async function getTorrent(id: number): Promise<Torrent> {
    return adminApi.get(path`/admin/torrents/${id}`);
}

// 代查 sukebei RSS（後端驗參數）；client 端經 app/api/admin/torrents/search 呼叫，不直接走 Server Action
export async function searchTorrents({ q, c, f }: TorrentSearchParams): Promise<TorrentSearchResult[]> {
    // 後端 q 必填；query 組裝會略過空字串，空查詢直接當沒結果（client 本來就不會送空查詢）
    if (!q) return [];
    return adminApi.get("/admin/torrents/search", { query: { q, c, f } });
}

// 以下寫入由 client 元件直接呼叫：回 ActionResult 不 throw —— 後端錯誤帶 status（409 / 422 / 507 等），
// throw 出去在 production 會被 Next 剝掉（見 libs/api-error.ts 的 ActionFailure）

export async function postTorrent(magnetUri: string): Promise<ActionResult> {
    // 後端回 201 + 新任務；client 只看成敗、列表靠 WS 事件刷新，不讀 body
    return runAction(() => adminApi.send("POST", "/admin/torrents", { json: { magnet_uri: magnetUri } }));
}

export async function createTorrentDownloadLinks(id: number): Promise<ActionResult<TorrentDownloadLink[]>> {
    return runAction(async () => {
        const links = await adminApi.post<TorrentDownloadLink[]>(path`/admin/torrents/${id}/download_links`);
        // 後端回相對路徑，補上 base 給瀏覽器直接下載 — 必須用公開位址，
        // production 的 API_URL 是 docker 內網 hostname，瀏覽器解析不了
        const base = process.env.API_PUBLIC_URL || process.env.API_URL;
        return links.map((l) => ({ ...l, url: `${base}${l.url}` }));
    });
}

export async function retryTorrent(id: number): Promise<ActionResult> {
    return runAction(() => adminApi.send("PATCH", path`/admin/torrents/${id}/pending`));
}

export async function deleteTorrent(id: number): Promise<ActionResult> {
    return runAction(() => adminApi.send("DELETE", path`/admin/torrents/${id}`));
}
