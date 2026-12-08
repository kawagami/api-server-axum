import type { PaginatedResponse } from './pagination';

// Torrent
export type TorrentStatus = 'pending' | 'downloading' | 'completed' | 'failed';

export interface TorrentFile {
  index: number;
  path: string;
  size: number;
}

// 即時進度（不存 DB，僅進行中任務的詳情 API 與 WS 推播帶）
export interface TorrentLive {
  progress: number;
  progress_bytes: number;
  total_bytes: number;
  down_speed: string;
  peers: number;
}

export interface Torrent {
  id: number;
  info_hash: string;
  magnet_uri: string;
  name: string | null;
  status: TorrentStatus;
  total_size: number | null;
  files: TorrentFile[] | null;
  error: string | null;
  created_by: string;
  created_at: string;
  /** 拿到 metadata、開始下載的時間（重啟續傳不覆蓋）；還沒開始（排隊 / 解析 metadata，重跑會清回這個狀態）或 2026-11-19 前的舊資料為 null */
  started_at: string | null;
  completed_at: string | null;
  live?: TorrentLive;
}

export type TorrentPaginatedResponse = PaginatedResponse<Torrent>;

export interface TorrentDownloadLink {
  file_index: number;
  path: string;
  size: number;
  url: string;
  expires_at: string;
}

export interface TorrentStorage {
  disk: { total_bytes: number; available_bytes: number };
  torrent: { used_bytes: number; max_bytes: number };
}

/** `GET /admin/torrents/search`：代查 sukebei RSS 的一筆（RSS 只回最新 75 筆、不分頁不排序） */
export interface TorrentSearchResult {
  title: string;
  info_hash: string;
  /** 可直接丟 postTorrent */
  magnet_uri: string;
  size_bytes: number;
  seeders: number;
  leechers: number;
  downloads: number;
  category_id: string;
  category: string;
  trusted: boolean;
  remake: boolean;
  published_at: string | null;
  view_url: string;
}

export interface TorrentSearchParams {
  q: string;
  /** 分類代碼，如 `0_0`（全部）、`2_2` */
  c?: string;
  /** 0 = 不過濾、1 = 排除 remake、2 = 只要 trusted */
  f?: number;
}

export interface TorrentProgressEvent extends TorrentLive {
  id: number;
  name: string;
}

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
