import type { WsEvent } from './generated/WsEvent';

export type { WsEvent as WsEventType } from './generated/WsEvent';
export type { DisplayTrackedConnection as WsConnection } from './generated/DisplayTrackedConnection';

// 會彈全站 toast / 進通知列表的子集。torrent 進度只有後台 torrents 頁在看，
// 下載中每 5 秒推一次，彈成 toast 會洗版
export type WsNotifyEventType = Exclude<WsEvent, `torrent_${string}`>;

export interface WsNotification {
  id: number;
  type: WsNotifyEventType;
  data: unknown;
}

// user_joined / user_left 的 payload（後端 services/ws/socket.rs 的 broadcast_to_admins，只推給有 `ws:read` 的管理員連線）。
// user_joined 帶滿 WsConnection 的所有欄位，admin 頁可直接據此插入新列；user_left 只帶識別欄位。
export interface WsUserEventData {
  addr: string;
  user_name: string | null;
  real_ip: string;
  connected_at?: string;
  user_agent?: string;
}
