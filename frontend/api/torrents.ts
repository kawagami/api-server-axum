import "server-only";

import { adminApi, path } from "@/libs/backend";
import type { Torrent, TorrentPaginatedResponse, TorrentDownloadLink, TorrentSearchParams, TorrentSearchResult, TorrentStorage } from "@/types";

// 讀取：頁面初載走 Server Component，之後的輪詢 / WS 觸發刷新走 app/api/admin/torrents/** Route Handler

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

// 代查 sukebei RSS（後端驗參數）
export async function searchTorrents({ q, c, f }: TorrentSearchParams): Promise<TorrentSearchResult[]> {
    // 後端 q 必填；query 組裝會略過空字串，空查詢直接當沒結果（client 本來就不會送空查詢）
    if (!q) return [];
    return adminApi.get("/admin/torrents/search", { query: { q, c, f } });
}

/** 後端回 201 + 新任務；呼叫端只看成敗、列表靠 WS 事件刷新，不讀 body */
export async function postTorrent(magnetUri: string): Promise<void> {
    await adminApi.send("POST", "/admin/torrents", { json: { magnet_uri: magnetUri } });
}

export async function createTorrentDownloadLinks(id: number): Promise<TorrentDownloadLink[]> {
    const links = await adminApi.post<TorrentDownloadLink[]>(path`/admin/torrents/${id}/download_links`);
    // 後端回相對路徑，補上 base 給瀏覽器直接下載 — 必須用公開位址，
    // production 的 API_URL 是 docker 內網 hostname，瀏覽器解析不了
    const base = process.env.API_PUBLIC_URL || process.env.API_URL;
    return links.map((l) => ({ ...l, url: `${base}${l.url}` }));
}

export async function retryTorrent(id: number): Promise<void> {
    await adminApi.send("PATCH", path`/admin/torrents/${id}/pending`);
}

export async function deleteTorrent(id: number): Promise<void> {
    await adminApi.send("DELETE", path`/admin/torrents/${id}`);
}
