//! 阿瓦隆房型參數。大廳 / 房間狀態走 `common::room` 泛型框架。N 人房，部署重啟會保留對局（`room::persist`）。

use std::net::SocketAddr;

use serde_json::{json, Map, Value};

use super::engine::AvalonState;
use super::roles::{build_roles, Options};
use crate::games::common::room::{persist::PersistentRoom, RoomHub, RoomHubInner, RoomKind};

pub const MIN_PLAYERS: usize = 5;
pub const MAX_PLAYERS: usize = 10;

/// marker type：impl `RoomKind` 提供阿瓦隆的靜態參數。
pub struct AvalonRoom;

impl RoomKind for AvalonRoom {
    type Playing = AvalonState;
    type Options = Options;

    const NAME: &'static str = super::NAME;
    const MIN_PLAYERS: usize = MIN_PLAYERS;
    const MAX_PLAYERS: usize = MAX_PLAYERS;
    const RESUMABLE: bool = true;
    // 重新整理後接回等待房的人，要靠它知道自己是不是房主
    const SEAT_IN_ROOM_UPDATE: bool = true;

    fn default_room_name(id: u64) -> String {
        format!("房 #{id}")
    }

    fn parse_options(data: Option<&Value>) -> Options {
        Options {
            mordred: data
                .and_then(|d| d.pointer("/options/mordred"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            oberon: data
                .and_then(|d| d.pointer("/options/oberon"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        }
    }

    fn extend_room_snapshot(options: &Options, obj: &mut Map<String, Value>) {
        obj.insert(
            "options".into(),
            json!({ "mordred": options.mordred, "oberon": options.oberon }),
        );
    }

    fn push_resume(
        room: &Room,
        seat: usize,
        who: SocketAddr,
        outbox: &mut Vec<(SocketAddr, String)>,
    ) {
        super::service::push_resume(room, seat, who, outbox);
    }

    /// 能組出合法角色表的最少人數（莫德雷／奧伯倫各佔一個壞人名額，見 `roles::build_roles`）。
    /// 任何人數都組不出來時回 `MAX_PLAYERS + 1`，`can_start` 就永遠是 false。
    fn min_players(options: &Options) -> usize {
        (MIN_PLAYERS..=MAX_PLAYERS)
            .find(|&n| build_roles(n, *options).is_ok())
            .unwrap_or(MAX_PLAYERS + 1)
    }
}

impl PersistentRoom for AvalonRoom {
    const SAVE_VERSION: u32 = 1;
}

pub type AvalonHub = RoomHub<AvalonRoom>;
pub type AvalonHubInner = RoomHubInner<AvalonRoom>;
pub type Room = crate::games::common::room::Room<AvalonRoom>;
pub use crate::games::common::room::RoomState;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn min_players_follows_special_roles() {
        let min = |mordred, oberon| AvalonRoom::min_players(&Options { mordred, oberon });
        assert_eq!(min(false, false), 5);
        assert_eq!(min(true, false), 7);
        assert_eq!(min(false, true), 7);
        assert_eq!(min(true, true), 10);
    }
}
