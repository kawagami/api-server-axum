use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

/// `torrents.status`。DB 沒有 CHECK 約束，讀到不認得的值整支查詢會失敗 —— 新增狀態先上程式再寫資料
#[derive(Serialize, sqlx::Type, Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum TorrentStatus {
    Pending,
    Downloading,
    Completed,
    Failed,
}

#[derive(Serialize, FromRow, Clone)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Torrent {
    pub id: i32,
    pub info_hash: String,
    pub magnet_uri: String,
    pub name: Option<String>,
    pub status: TorrentStatus,
    pub total_size: Option<i64>,
    #[sqlx(json(nullable))]
    pub files: Option<Vec<TorrentFile>>,
    pub error: Option<String>,
    pub created_by: String,
    pub created_at: DateTime<Utc>,
    /// 拿到 metadata、開始下載的時間（重啟續傳不覆蓋；重跑清空）。耗時 = completed_at - started_at。
    /// 還沒開始或 2026-11-19 前的舊資料為 null
    pub started_at: Option<DateTime<Utc>>,
    pub completed_at: Option<DateTime<Utc>>,
}

/// 進行中任務的即時進度（不存 DB）。列表 / 詳情 API 的 `live` 與 WS `torrent_progress` 共用這個形狀
/// —— 前端 `types/torrent.ts` 的 `TorrentLive` / `TorrentProgressEvent extends TorrentLive`。
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentLive {
    /// 0–100，四捨五入到小數兩位
    pub progress: f64,
    pub progress_bytes: u64,
    pub total_bytes: u64,
    /// librqbit 的人類可讀速率（如 `"1.23 MiB/s"`），不是數字
    pub down_speed: String,
    pub peers: u32,
}

/// `GET /admin/torrents`（每筆）與 `GET /admin/torrents/{id}`：DB row 攤平 + 進行中任務的 `live`
/// （非進行中則不帶此欄）
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentDetail {
    #[serde(flatten)]
    pub torrent: Torrent,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub live: Option<TorrentLive>,
}

/// WS `torrent_progress` 的 payload
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentProgressEvent<'a> {
    pub id: i32,
    pub name: &'a str,
    #[serde(flatten)]
    pub live: TorrentLive,
}

/// `GET /admin/torrents/storage`
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentStorage {
    pub disk: DiskUsage,
    pub torrent: TorrentQuota,
}

/// TORRENT_PATH 所在檔案系統（statvfs）
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct DiskUsage {
    pub total_bytes: u64,
    /// 非 root 可用容量
    pub available_bytes: u64,
}

/// torrent 配額：DB 內所有任務的 total_size 加總 vs `torrent_max_total_size_gb`
#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentQuota {
    pub used_bytes: i64,
    pub max_bytes: i64,
}

/// files JSONB 內的單一檔案
#[derive(Serialize, Deserialize, Clone)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentFile {
    pub index: usize,
    pub path: String,
    pub size: u64,
}

#[derive(Deserialize)]
pub struct CreateTorrent {
    pub magnet_uri: String,
}

/// `GET /admin/torrents/search` 的查詢參數，對應 sukebei 的 `q` / `c` / `f`
#[derive(Deserialize)]
pub struct TorrentSearchQuery {
    pub q: String,
    /// 分類，如 `0_0`（全部）、`2_2`（Real Life - Videos）；省略 = 全部
    pub c: Option<String>,
    /// 0 = 不過濾、1 = 排除 remake、2 = 只要 trusted；省略 = 0
    pub f: Option<u8>,
}

/// 搜尋結果一筆（來源是 sukebei RSS，欄位名照本站慣例改寫）
#[derive(Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct TorrentSearchResult {
    pub title: String,
    pub info_hash: String,
    /// 由 info_hash + 標題 + sukebei 預設 tracker 組成，可直接丟 `POST /admin/torrents`
    pub magnet_uri: String,
    pub size_bytes: u64,
    pub seeders: u32,
    pub leechers: u32,
    pub downloads: u32,
    pub category_id: String,
    pub category: String,
    pub trusted: bool,
    pub remake: bool,
    pub published_at: Option<DateTime<Utc>>,
    pub view_url: String,
}

/// 下載連結的短效 JWT claims（與 admin/member JWT 無關）
#[derive(Serialize, Deserialize)]
pub struct TorrentDownloadClaims {
    pub exp: usize,
    pub purpose: String,
    /// 發行者 user id — 下載時即時重查權限，權限被拔掉連結立即失效
    pub sub: String,
    pub torrent_id: i32,
    pub file_index: usize,
}

pub const DOWNLOAD_TOKEN_PURPOSE: &str = "torrent_download";

#[derive(Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct DownloadLink {
    pub file_index: usize,
    pub path: String,
    pub size: u64,
    pub url: String,
    pub expires_at: DateTime<Utc>,
}
