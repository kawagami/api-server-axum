import type { AuditLog as AuditLogRow } from './generated/AuditLog';
import type { ImageRecord } from './generated/ImageRecord';
import type { Log as LogRow } from './generated/Log';
import type { SettingView } from './generated/SettingView';

export type { AdminOverview } from './generated/AdminOverview';
export type { AuditLog } from './generated/AuditLog';
export type { DailyVisitorStat as VisitorDayCount } from './generated/DailyVisitorStat';
export type { GameSummary as GameOverview } from './generated/GameSummary';
export type { ImageRecord as Image } from './generated/ImageRecord';
export type { ImageSummary } from './generated/ImageSummary';
export type { Log } from './generated/Log';
export type { SettingView as Setting } from './generated/SettingView';
export type { VisitorsStats as VisitorStats } from './generated/VisitorsStats';

export type ImageStatus = ImageRecord['status'];

export type SettingValue = SettingView['value'];

export type SettingsResponse = Record<string, SettingView[]>;

export type AuditActorType = AuditLogRow['actor_type'];

export type LogLevel = LogRow['level'];

// Audit Log
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * `GET /settings/public`：公開設定白名單（後端 `PUBLIC_KEYS`），值已是實際型別（物件 / 陣列 / 布林 / 數字）。
 * 非字串欄位刻意宣告成 unknown：值可由後台任意改、後端轉不動時會原樣退回字串，
 * 收斂壞值是各 resolver 的責任，宣告成精確型別只會給出假的安全感。
 */
export interface PublicSettings {
    site_theme?: string;          // 7 套主題之一 或 'auto'（每日輪播）
    default_color_mode?: string;  // light / dark / system
    theme_rotation?: unknown;     // 星期→主題對應表（物件），normalizeRotation 收斂
    home_features?: unknown;      // 首頁功能卡片（字串陣列），resolveHomeFeatures 收斂
    enabled_features?: unknown;   // instance 功能開關（"all" 或字串陣列），resolveEnabledFeatures 收斂
    image_client_compress?: unknown; // 前端上傳前壓縮開關（布林）
    image_client_quality?: unknown;  // 前端壓縮品質（1–100）
    image_client_max_edge?: unknown; // 前端壓縮長邊上限 px
}
