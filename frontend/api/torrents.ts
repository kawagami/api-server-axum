"use server";

import adminRequest from "@/libs/adminRequest";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { Torrent, TorrentPaginatedResponse, TorrentDownloadLink, TorrentSearchParams, TorrentSearchResult, TorrentStorage } from "@/types";

export async function getTorrents(
    status: string | null = null,
    page = 1,
    perPage = 50,
): Promise<TorrentPaginatedResponse> {
    const params = new URLSearchParams();
    if (status) params.append("status", status);
    params.append("page", String(page));
    params.append("per_page", String(perPage));

    return adminRequest<TorrentPaginatedResponse>({
        url: `${process.env.API_URL}/admin/torrents?${params}`,
    });
}

export async function getTorrentStorage(): Promise<TorrentStorage> {
    return adminRequest<TorrentStorage>({ url: `${process.env.API_URL}/admin/torrents/storage` });
}

// 詳情：進行中任務帶 live 即時進度（列表 API 不帶），頁面掛載時用來補回進度
export async function getTorrent(id: number): Promise<Torrent> {
    return adminRequest<Torrent>({ url: `${process.env.API_URL}/admin/torrents/${id}` });
}

// 代查 sukebei RSS（後端驗參數）；client 端經 app/api/admin/torrents/search 呼叫，不直接走 Server Action
export async function searchTorrents({ q, c, f }: TorrentSearchParams): Promise<TorrentSearchResult[]> {
    const params = new URLSearchParams({ q });
    if (c) params.append("c", c);
    if (f !== undefined) params.append("f", String(f));
    return adminRequest<TorrentSearchResult[]>({ url: `${process.env.API_URL}/admin/torrents/search?${params}` });
}

// 以下寫入由 client 元件直接呼叫：回 ActionResult 不 throw —— 後端錯誤帶 status（409 / 422 / 507 等），
// throw 出去在 production 會被 Next 剝掉（見 libs/api-error.ts 的 ActionFailure）

export async function postTorrent(magnetUri: string): Promise<ActionResult> {
    return runAction(async () => {
        await adminRequest({
            url: `${process.env.API_URL}/admin/torrents`,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ magnet_uri: magnetUri }),
        });
    });
}

export async function createTorrentDownloadLinks(id: number): Promise<ActionResult<TorrentDownloadLink[]>> {
    return runAction(async () => {
        const links = await adminRequest<TorrentDownloadLink[]>({
            url: `${process.env.API_URL}/admin/torrents/${id}/download_links`,
            method: "POST",
        });
        // 後端回相對路徑，補上 base 給瀏覽器直接下載 — 必須用公開位址，
        // production 的 API_URL 是 docker 內網 hostname，瀏覽器解析不了
        const base = process.env.API_PUBLIC_URL || process.env.API_URL;
        return links.map((l) => ({ ...l, url: `${base}${l.url}` }));
    });
}

export async function retryTorrent(id: number): Promise<ActionResult> {
    return runAction(async () => {
        await adminRequest({
            url: `${process.env.API_URL}/admin/torrents/${id}/pending`,
            method: "PATCH",
        });
    });
}

export async function deleteTorrent(id: number): Promise<ActionResult> {
    return runAction(async () => {
        await adminRequest({
            url: `${process.env.API_URL}/admin/torrents/${id}`,
            method: "DELETE",
        });
    });
}
