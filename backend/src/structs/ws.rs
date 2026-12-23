use serde::Serialize;
use serde_json::{json, Value};

/// 站台 WS 統一信封序列化。應用層訊息一律 `{ type, data }`；
/// 遊戲訊息額外帶 `game` 欄（邏輯頻道）。所有送出端走此處，杜絕格式長歪。
pub fn envelope(typ: impl Serialize, data: Value) -> String {
    json!({ "type": typ, "data": data }).to_string()
}

pub fn game_envelope(game: &str, typ: &str, data: Value) -> String {
    json!({ "game": game, "type": typ, "data": data }).to_string()
}

/// 站台事件名（信封的 `type`）
#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum WsEvent {
    BlogCreated,
    UserJoined,
    UserLeft,
    TorrentProgress,
    TorrentCompleted,
    TorrentFailed,
    /// metadata 這輪沒找到 peers，還有額度 → 留在 pending 排隊重試
    TorrentRetrying,
    /// 後台「發訊息給指定連線」的單點推送（非廣播，走 routes/ws.rs 的 send_message，即 POST /admin/ws/messages）
    AdminMessage,
}

/// `POST /admin/ws/messages` 的回應。失敗一律走非 2xx，所以成功時恆為 `true`
#[derive(serde::Serialize)]
pub struct SendMessageResponse {
    pub sent: bool,
}

/// `POST /admin/ws/ticket` 的回應：30 秒一次性 WS 連線票
#[derive(serde::Serialize)]
pub struct WsTicketResponse {
    pub ticket: String,
}

/// `POST /admin/ws/messages` 的 body（admin 點對點直送）。
#[derive(serde::Deserialize)]
pub struct SendMessageRequest {
    pub addr: String,
    pub message: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 前端靠 `type` 字串分派，enum 要序列化成 snake_case 字串而不是物件
    #[test]
    fn event_name_is_snake_case_string() {
        assert_eq!(
            envelope(WsEvent::TorrentRetrying, json!({ "id": 1 })),
            r#"{"data":{"id":1},"type":"torrent_retrying"}"#
        );
    }
}
