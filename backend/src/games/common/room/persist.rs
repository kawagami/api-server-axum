//! 重啟保局：關機時把房間存進 Redis，下一個行程開機時載回，玩家用座位憑證自動接回。
//!
//! 只涵蓋收得到 SIGTERM 的重啟（部署）；panic 退出、OOM 被殺都存不到。

use serde::{de::DeserializeOwned, Deserialize, Serialize};

use super::*;
use crate::repositories::redis;

/// 對局能跨重啟保留的房型。必須是 `RESUMABLE`：載回來的座位全是離線，要靠憑證接回。
pub trait PersistentRoom:
    RoomKind<Playing: Serialize + DeserializeOwned, Options: Serialize + DeserializeOwned>
{
    /// 存檔格式版本。`Playing` / `Options` 或下面的 `Saved*` **改了欄位或意義就要加一**：
    /// 新舊版本對不上時整份丟掉，不會拿舊資料硬套新規則。
    const SAVE_VERSION: u32;
}

/// 存檔留多久。只要撐過一次部署；太久會把早就散掉的局載回來。
const SAVE_TTL_SECS: u64 = 600;
/// 關機時寫入的上限，算進 docker 的 10 秒 grace period（見 `main.rs` 的 `DRAIN_TIMEOUT`）。
const SAVE_TIMEOUT: Duration = Duration::from_secs(2);
/// 開機時讀取的上限：Redis 沒回應也要照常開機。
const LOAD_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Serialize, Deserialize)]
struct SavedHub<S, O> {
    version: u32,
    next_id: u64,
    rooms: Vec<SavedRoom<S, O>>,
}

#[derive(Serialize, Deserialize)]
struct SavedRoom<S, O> {
    id: u64,
    name: String,
    invite: String,
    players: Vec<SavedPlayer>,
    options: O,
    /// `None` = 等待中
    playing: Option<S>,
}

/// 不存連線：重啟後所有連線都斷了，離線時刻也從載回那刻重新起算。
#[derive(Serialize, Deserialize)]
struct SavedPlayer {
    name: String,
    token: String,
    result: Option<Vec<String>>,
}

fn key<K: RoomKind>() -> String {
    format!("game:{}:saved_rooms", K::NAME)
}

/// 取出 hub 裡所有房間並序列化；沒有房間回 `None`。
pub(super) fn take_saved<K: PersistentRoom>(
    h: &mut RoomHubInner<K>,
) -> Option<Result<String, serde_json::Error>> {
    if h.rooms.is_empty() {
        return None;
    }
    let rooms = std::mem::take(&mut h.rooms)
        .into_values()
        .map(|r| SavedRoom {
            id: r.id,
            name: r.name,
            invite: r.invite,
            players: r
                .players
                .into_iter()
                .map(|p| SavedPlayer {
                    name: p.name,
                    token: p.token,
                    result: p.result,
                })
                .collect(),
            options: r.options,
            playing: match r.state {
                RoomState::Waiting => None,
                RoomState::Playing(s) => Some(s),
            },
        })
        .collect();
    Some(serde_json::to_string(&SavedHub {
        version: K::SAVE_VERSION,
        next_id: h.next_id,
        rooms,
    }))
}

/// 把存檔放回 hub，座位全部離線。回傳每個座位的保留計時，呼叫端要逐一 `watch_hold`。
pub(super) fn restore<K: PersistentRoom>(
    h: &mut RoomHubInner<K>,
    json: &str,
) -> Result<Vec<Hold>, String> {
    let saved: SavedHub<K::Playing, K::Options> =
        serde_json::from_str(json).map_err(|e| e.to_string())?;
    if saved.version != K::SAVE_VERSION {
        return Err(format!(
            "存檔版本 {}，程式版本 {}",
            saved.version,
            K::SAVE_VERSION
        ));
    }
    let since = Instant::now();
    let mut holds = Vec::new();
    h.next_id = h.next_id.max(saved.next_id);
    for r in saved.rooms {
        let room = Room {
            id: r.id,
            name: r.name,
            invite: r.invite,
            players: r
                .players
                .into_iter()
                .map(|p| Player {
                    name: p.name,
                    conn: Conn::Offline(since),
                    token: p.token,
                    result: p.result,
                })
                .collect(),
            options: r.options,
            state: r.playing.map_or(RoomState::Waiting, RoomState::Playing),
        };
        holds.extend((0..room.players.len()).map(|seat| Hold::new(&room, seat, since)));
        h.rooms.insert(room.id, room);
    }
    Ok(holds)
}

/// 關機前存檔。**呼叫後這個 hub 永久鎖住**，只能在行程即將結束時用：
/// WS 連線要到行程結束才斷，存檔後還處理動作的話，玩家看到投票成功、重啟後卻不見了。
pub async fn save<K: PersistentRoom>(hub: &RoomHub<K>, state: &AppState) {
    let mut h = hub.clone().lock_owned().await;
    let count = h.rooms.len();
    let saved = take_saved(&mut h);
    // 不能等函式結束就放開：hub 已清空，這時送來的 resume_room 會收到 resume_failed，前端就把憑證丟了
    std::mem::forget(h);
    let json = match saved {
        None => return,
        Some(Ok(json)) => json,
        Some(Err(e)) => {
            tracing::error!("{} 房間序列化失敗，對局不保留: {e}", K::NAME);
            return;
        }
    };
    let key = key::<K>();
    let write = redis::cache_set(state.get_redis_pool(), &key, &json, SAVE_TTL_SECS);
    match tokio::time::timeout(SAVE_TIMEOUT, write).await {
        Ok(Ok(())) => tracing::info!("{} 存了 {count} 間房，等重啟後接回", K::NAME),
        Ok(Err(e)) => tracing::error!("{} 房間存檔失敗，對局不保留: {e:?}", K::NAME),
        Err(_) => tracing::error!("{} 房間存檔逾時，對局不保留", K::NAME),
    }
}

/// 開機時載回。必須在開始收連線**之前**跑完，否則先連上的人會收到 `resume_failed`。
/// 讀取即刪除：之後若當機重啟，不會把更早的局面載回來。
pub async fn load<K: PersistentRoom>(hub: &RoomHub<K>, state: &AppState) {
    const { assert!(K::RESUMABLE) };
    let key = key::<K>();
    let read = redis::cache_getdel(state.get_redis_pool(), &key);
    let json = match tokio::time::timeout(LOAD_TIMEOUT, read).await {
        Ok(Ok(Some(json))) => json,
        Ok(Ok(None)) => return,
        Ok(Err(e)) => {
            tracing::warn!("{} 存檔讀取失敗，略過: {e:?}", K::NAME);
            return;
        }
        Err(_) => {
            tracing::warn!("{} 存檔讀取逾時，略過", K::NAME);
            return;
        }
    };
    let mut h = hub.lock().await;
    match restore(&mut h, &json) {
        Ok(holds) => {
            tracing::info!("{} 載回 {} 間房", K::NAME, h.rooms.len());
            for hold in holds {
                watch_hold(hub, state, hold);
            }
        }
        // 只記原因不記內容：存檔裡有座位憑證與角色
        Err(e) => tracing::warn!("{} 存檔與目前版本不符，丟棄: {e}", K::NAME),
    }
}
