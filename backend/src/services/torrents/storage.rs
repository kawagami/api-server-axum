use super::manager::max_total_bytes;
use crate::{
    errors::{AppError, SystemError},
    repositories::torrents as torrents_repo,
    state::AppState,
    structs::torrents::{DiskUsage, TorrentQuota, TorrentStorage},
    utils::disk::disk_space,
};

/// 儲存空間概況：TORRENT_PATH 所在檔案系統的實際剩餘 + torrent 配額用量
pub async fn storage_stats(state: &AppState) -> Result<TorrentStorage, AppError> {
    let manager = state.get_torrents();
    let disk = disk_space(manager.base_path())
        .map_err(|e| SystemError::Internal(format!("statvfs failed: {e}")))?;

    let used = torrents_repo::total_size_sum(state.get_pool()).await?;
    let max_bytes = max_total_bytes(state);

    Ok(TorrentStorage {
        disk: DiskUsage {
            total_bytes: disk.total,
            available_bytes: disk.available,
        },
        torrent: TorrentQuota {
            used_bytes: used,
            max_bytes,
        },
    })
}
