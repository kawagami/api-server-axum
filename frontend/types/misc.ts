// Image (server storage)
/** 上傳預設 `unused`，被內容引用後轉 `active`；`unused` 會由排程清除 */
export type ImageStatus = 'active' | 'unused';

export interface Image {
  id: number;
  storage_key: string;
  url: string;
  status: ImageStatus;
  /** 以下三個為模糊預覽用；寬高上傳時一定有，`blur_data_url` 在小圖編碼失敗時為 null */
  width: number | null;
  height: number | null;
  blur_data_url: string | null;
  /** 實際落地的檔案大小；只有檔案已遺失的舊圖為 null */
  size_bytes: number | null;
}

/** `GET /admin/images/summary`：整張表（套擁有者過濾）的張數與容量，列表分頁後頂端統計靠它 */
export interface ImageSummary {
  total: number;
  total_bytes: number;
  active: number;
  unused: number;
  unused_bytes: number;
}

// Setting
/** 設定值照 key 的型別出站（後端 `services/app_settings.rs` 的 `TYPED_KEYS`）：
 *  整數、布林、JSON（theme_rotation 物件、home_features / enabled_features 陣列，enabled_features 另有 `"all"`），
 *  其餘是字串。PATCH 也照同一個型別送，不要先 JSON.stringify */
export type SettingValue = string | number | boolean | string[] | Record<string, string>;

export interface Setting {
  key: string;
  value: SettingValue;
  description: string;
  category: string;
}

export type SettingsResponse = Record<string, Setting[]>;

// Audit Log
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** 操作者身分。member 的稽核 2026-08-09 起才記，在那之前的列一律 admin */
export type AuditActorType = 'admin' | 'member';

export interface AuditLog {
  id: number;
  actor_type: AuditActorType;
  /** admin 是顯示名；member 是 `member#{id}`（後端不為了稽核多打一次 DB 取名字） */
  actor: string;
  method: string;
  path: string;
  query: string | null;
  status_code: number;
  /** 對應 `Log.request_id`，可撈該次請求的完整軌跡（2026-08-06 前的舊列為 null） */
  request_id: string | null;
  created_at: string;
}

// Games overview（admin 即時對局總覽）
export interface GameOverview {
  game: string;
  waiting: number;
  playing: number;
  players_in_game: number;
  queued: number;
  lobby: number;
}

// 到訪統計（admin）：HLL 不重複到訪，今日來自 Redis、昨日以前來自 DB，後端已合好
export interface VisitorDayCount {
  date: string;
  unique_visitors: number;
}

export interface VisitorStats {
  today: VisitorDayCount;
  last_n_days_unique: number; // 跨日去重總數，≤ history 每日相加
  history: VisitorDayCount[];
}

// Log
export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export interface Log {
  id: number;
  level: LogLevel;
  message: string;
  target: string;
  file: string | null;
  line: number | null;
  // 對應 `x-request-id` / 錯誤 body 的 request_id；非請求路徑的 log（排程 job、啟動期）為 null
  request_id: string | null;
  // event 與 span 的其餘 field。`self` = 真正的錯誤細節（message 只是固定字串）、
  // 另有 method / path / latency 等，內容依 log 來源而異，故不收斂成具名型別
  fields: Record<string, unknown> | null;
  created_at: string;
}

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

/**
 * `GET /admin/stats/overview`：後台儀表板的各項數量。呼叫者沒權限（或功能關閉）的欄位整欄省略。
 * `blogs` 口徑同後台文章頁（一般管理員只算自己的、含隱藏），其餘全站。
 */
export interface AdminOverview {
  blogs?: number;
  blog_comments?: number;
  messages?: number;
  members?: number;
  connections?: number;
}
