"use server";

import * as torrents from "@/api/torrents";
import { runAction, type ActionResult } from "@/libs/api-error";
import type { TorrentDownloadLink } from "@/types";

// 寫入由 client 元件直接呼叫：回 ActionResult 不 throw —— 後端錯誤帶 status（409 / 422 / 507 等），
// throw 出去在 production 會被 Next 剝掉（見 libs/api-error.ts 的 ActionFailure）

export async function postTorrent(magnetUri: string): Promise<ActionResult> {
    return runAction(() => torrents.postTorrent(magnetUri));
}

export async function createTorrentDownloadLinks(id: number): Promise<ActionResult<TorrentDownloadLink[]>> {
    return runAction(() => torrents.createTorrentDownloadLinks(id));
}

export async function retryTorrent(id: number): Promise<ActionResult> {
    return runAction(() => torrents.retryTorrent(id));
}

export async function deleteTorrent(id: number): Promise<ActionResult> {
    return runAction(() => torrents.deleteTorrent(id));
}
