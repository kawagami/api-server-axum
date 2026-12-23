import type { TorrentDetail } from './generated/TorrentDetail';
import type { PaginatedResponse } from './pagination';

export type { DownloadLink as TorrentDownloadLink } from './generated/DownloadLink';
export type { TorrentDetail as Torrent } from './generated/TorrentDetail';
export type { TorrentFile } from './generated/TorrentFile';
export type { TorrentLive } from './generated/TorrentLive';
export type { TorrentProgressEvent } from './generated/TorrentProgressEvent';
export type { TorrentSearchResult } from './generated/TorrentSearchResult';
export type { TorrentStatus } from './generated/TorrentStatus';
export type { TorrentStorage } from './generated/TorrentStorage';

export type TorrentPaginatedResponse = PaginatedResponse<TorrentDetail>;

export interface TorrentSearchParams {
  q: string;
  /** 分類代碼，如 `0_0`（全部）、`2_2` */
  c?: string;
  /** 0 = 不過濾、1 = 排除 remake、2 = 只要 trusted */
  f?: number;
}

// WS 事件 payload：後端用 json! 直接組，沒有對應 struct
export interface TorrentCompletedEvent {
  id: number;
  name: string;
  total_size: number;
}

export interface TorrentFailedEvent {
  id: number;
  name: string;
  reason: string;
}
