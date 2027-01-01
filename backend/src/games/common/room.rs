//! N 人房共用框架：大廳 / 房間 CRUD / 座位 / 斷線，泛型於 `RoomKind`。
//!
//! 2 人對戰走 `common::{hub,service}`（桌位 + 配對 + 計時）；N 人子系統（avalon / farm）
//! 走這裡：各遊戲以 marker type impl `RoomKind` 提供靜態參數，共通指令由 `handle_common`
//! 統一分派；開局骨架是 `start_game`，遊戲只提供建狀態與開局推送兩個 closure。
//! 對局動作與遊戲專屬廣播留在各自 `service.rs`；部署重啟時保留對局在 `room/persist.rs`。

use std::collections::{HashMap, HashSet};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};
use tokio::sync::Mutex;
use uuid::Uuid;

use crate::state::AppState;

pub mod persist;

/// N 人房遊戲的靜態參數。各遊戲在 `hub.rs` 以 marker type 實作。
pub trait RoomKind: Send + Sized + 'static {
    /// 對局中的完整狀態（engine state）。
    type Playing: Send;
    /// 建房選項；無選項用 `()`。
    type Options: Default + Send;

    /// 遊戲代號（registry key / WS 信封 `game` 欄）。
    const NAME: &'static str;
    const MIN_PLAYERS: usize;
    const MAX_PLAYERS: usize;
    /// `room_update` 是否逐人注入 `your_seat`（等待中有人離開會重編號）。
    const SEAT_IN_ROOM_UPDATE: bool = false;

    /// 斷線是否保留座位讓人接回。`false` = 斷線等同離開（對局中就是整局中止）。
    const RESUMABLE: bool = false;

    /// 未命名房的預設房名。
    fn default_room_name(id: u64) -> String;

    /// 從 `create_room` 的 data 解析選項。
    fn parse_options(_data: Option<&Value>) -> Self::Options {
        Default::default()
    }

    /// `room_snapshot` 的附加欄位（如阿瓦隆的 `options`）。
    fn extend_room_snapshot(_options: &Self::Options, _obj: &mut Map<String, Value>) {}

    /// 有人接回對局時，補送給**那個座位**目前的畫面。`RESUMABLE` 的遊戲要實作。
    fn push_resume(
        _room: &Room<Self>,
        _seat: usize,
        _who: SocketAddr,
        _outbox: &mut Vec<(SocketAddr, String)>,
    ) {
    }

    /// 這組選項最少要幾人才能開局（阿瓦隆的特殊角色會拉高門檻）。
    /// `can_start` 與 `room_update.min_players` 都看這裡，前端不必自己鏡射規則。
    fn min_players(_options: &Self::Options) -> usize {
        Self::MIN_PLAYERS
    }
}

/// 單一 N 人遊戲的房間數上限。理由同 `common/service.rs` 的 `MAX_TABLES`，
/// 但 N 人房一間佔的資源更多（每間帶一份對局狀態 + 最多 10 個座位），故收得更緊。
const MAX_ROOMS: usize = 100;

/// 斷線後座位保留多久（`RESUMABLE`）。等待中較短：開局會被離線的人卡住；
/// 但要夠房主切去通訊軟體傳連結揪人再回來。
const WAITING_GRACE: Duration = Duration::from_secs(120);
const PLAYING_GRACE: Duration = Duration::from_secs(300);
/// 保留期間多久看一次房間狀態（對局可能在這段期間結束，期限要跟著縮短）
const HOLD_POLL: Duration = Duration::from_secs(10);

/// 房主永遠是第一個座位：他離開房間就解散，其他人離開只會讓後面的座位遞補。
pub const HOST_SEAT: usize = 0;

pub type RoomHub<K> = Arc<Mutex<RoomHubInner<K>>>;

pub struct RoomHubInner<K: RoomKind> {
    pub rooms: HashMap<u64, Room<K>>,
    pub conn_room: HashMap<SocketAddr, u64>,
    pub lobby: HashSet<SocketAddr>,
    pub next_id: u64,
}

// 手寫 Default：derive 會多要求 K: Default。
impl<K: RoomKind> Default for RoomHubInner<K> {
    fn default() -> Self {
        Self {
            rooms: HashMap::new(),
            conn_room: HashMap::new(),
            lobby: HashSet::new(),
            next_id: 0,
        }
    }
}

impl<K: RoomKind> RoomHubInner<K> {
    pub fn is_committed(&self, who: SocketAddr) -> bool {
        self.conn_room.contains_key(&who)
    }
}

pub struct Room<K: RoomKind> {
    pub id: u64,
    pub name: String,
    /// 邀請連結用的代碼。不用 `id`：server 重啟後 id 可能從 0 重來，舊連結會把人帶進別人的房。
    pub invite: String,
    /// 座位順序＝加入順序；對局開始後固定。index = seat。
    pub players: Vec<Player>,
    pub options: K::Options,
    pub state: RoomState<K::Playing>,
}

pub struct Player {
    pub name: String,
    pub conn: Conn,
    /// 接回座位的憑證，只給本人。阿瓦隆靠它拿回私有角色，**不可放進任何廣播**。
    token: String,
    /// 上一局的結局（要送給**他本人**的訊息，含自己的角色）。有值 = 還沒按「再來一局」。
    /// 存成訊息而不是留著對局狀態：回到等待房後座位會遞補，舊狀態的座位號就對不上了。
    result: Option<Vec<String>>,
}

impl Player {
    fn new(name: String, addr: SocketAddr) -> Self {
        Player {
            name,
            conn: Conn::Online(addr),
            token: Uuid::new_v4().to_string(),
            result: None,
        }
    }
}

/// 離線時刻意不留位址：反向代理後面的 port 會重複使用，
/// 留著的話私有訊息可能送到之後拿到同一個 port 的陌生人手上。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Conn {
    Online(SocketAddr),
    Offline(Instant),
}

// 房間數少、Waiting 短命，Playing 大 payload 不 Box 也無記憶體壓力
#[allow(clippy::large_enum_variant)]
pub enum RoomState<S> {
    Waiting,
    Playing(S),
}

impl<K: RoomKind> Room<K> {
    pub fn seat_of(&self, who: SocketAddr) -> Option<usize> {
        self.players
            .iter()
            .position(|p| p.conn == Conn::Online(who))
    }

    /// 座位目前的連線；離線回 `None`。
    pub fn addr_of(&self, seat: usize) -> Option<SocketAddr> {
        match self.players.get(seat)?.conn {
            Conn::Online(addr) => Some(addr),
            Conn::Offline(_) => None,
        }
    }

    /// 在線的 `(seat, 位址)`。
    pub fn online(&self) -> impl Iterator<Item = (usize, SocketAddr)> + '_ {
        (0..self.players.len()).filter_map(|s| Some((s, self.addr_of(s)?)))
    }

    pub fn is_full(&self) -> bool {
        self.players.len() >= K::MAX_PLAYERS
    }

    pub fn can_start(&self) -> bool {
        matches!(self.state, RoomState::Waiting)
            && (K::min_players(&self.options)..=K::MAX_PLAYERS).contains(&self.players.len())
            && self.online().count() == self.players.len()
    }
}

// ---- 訊息 ----

pub fn msg<K: RoomKind>(typ: &str, data: Value) -> String {
    crate::structs::ws::game_envelope(K::NAME, typ, data)
}

/// 送出一批 outbox。**同一收件人的多則訊息保證按 push 順序抵達**
/// （靠 `AppState::send_outbox`；逐則 `send_to` 做不到，見該函式註解）。
pub fn flush(state: &AppState, outbox: Vec<(SocketAddr, String)>) {
    state.send_outbox(outbox);
}

pub fn err1<K: RoomKind>(state: &AppState, who: SocketAddr, reason: &str) {
    state.send_to(who, msg::<K>("error", json!({ "reason": reason })));
}

/// 同一則訊息推給房內所有玩家。
pub fn broadcast_to_room<K: RoomKind>(
    room: &Room<K>,
    m: String,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    for (_, p) in room.online() {
        outbox.push((p, m.clone()));
    }
}

/// 玩家暱稱（`nickname` 欄），trim、≤20 字；空則回 None 由呼叫端帶預設。
pub fn nickname(data: Option<&Value>) -> Option<String> {
    data.and_then(|d| d.get("nickname"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(20).collect())
}

// ---- 大廳 ----

pub fn lobby_snapshot<K: RoomKind>(hub: &RoomHubInner<K>) -> Value {
    let mut rooms: Vec<&Room<K>> = hub.rooms.values().collect();
    rooms.sort_by_key(|r| r.id);
    let list: Vec<Value> = rooms
        .iter()
        .map(|r| {
            json!({
                "id": r.id,
                "name": r.name,
                "players": r.players.len(),
                "max": K::MAX_PLAYERS,
                "status": if matches!(r.state, RoomState::Waiting) { "waiting" } else { "playing" },
            })
        })
        .collect();
    json!({ "rooms": list })
}

pub fn push_lobby_update<K: RoomKind>(
    hub: &RoomHubInner<K>,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    let m = msg::<K>("lobby_update", lobby_snapshot(hub));
    for &addr in &hub.lobby {
        outbox.push((addr, m.clone()));
    }
}

pub fn room_snapshot<K: RoomKind>(room: &Room<K>) -> Value {
    let players: Vec<Value> = room
        .players
        .iter()
        .enumerate()
        .map(|(seat, p)| {
            json!({ "seat": seat, "name": p.name, "online": room.addr_of(seat).is_some(),
                    "viewing_result": p.result.is_some() })
        })
        .collect();
    let mut v = json!({
        "room_id": room.id,
        "name": room.name,
        "invite": room.invite,
        "host_seat": HOST_SEAT,
        "players": players,
        "can_start": room.can_start(),
        "min_players": K::min_players(&room.options),
    });
    if let Value::Object(obj) = &mut v {
        K::extend_room_snapshot(&room.options, obj);
    }
    v
}

pub fn push_room_update<K: RoomKind>(room: &Room<K>, outbox: &mut Vec<(SocketAddr, String)>) {
    for (seat, p) in room.online() {
        outbox.push((p, room_update_for(room, seat)));
    }
}

/// 給某個座位的 `room_update`。`your_seat` 每則都帶當前值：等待中有人離開會重編號。
fn room_update_for<K: RoomKind>(room: &Room<K>, seat: usize) -> String {
    let mut v = room_snapshot(room);
    if K::SEAT_IN_ROOM_UPDATE {
        v["your_seat"] = json!(seat);
    }
    msg::<K>("room_update", v)
}

/// 把座位憑證交給剛入座的本人（只在建房／加入時送一次，接回後沿用）。
fn push_seat_token<K: RoomKind>(
    room: &Room<K>,
    who: SocketAddr,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    if let (true, Some(seat)) = (K::RESUMABLE, room.seat_of(who)) {
        let token = &room.players[seat].token;
        outbox.push((who, msg::<K>("seat_token", json!({ "token": token }))));
    }
}

// ---- 共通指令 ----

/// 分派大廳 / 房間共通指令；非共通指令回 `false` 由各遊戲 service 接手。
pub async fn handle_common<K: RoomKind>(
    hub: &RoomHub<K>,
    state: &AppState,
    who: SocketAddr,
    typ: &str,
    data: Option<&Value>,
) -> bool {
    match typ {
        "join_lobby" => join_lobby(hub, state, who).await,
        "list_rooms" => list_rooms(hub, state, who).await,
        "create_room" => create_room(hub, state, who, data).await,
        "join_room" => join_room(hub, state, who, data).await,
        "leave_room" => leave_room(hub, state, who).await,
        "resume_room" if K::RESUMABLE => resume_room(hub, state, who, data).await,
        "play_again" if K::RESUMABLE => play_again(hub, state, who).await,
        "detach_room" if K::RESUMABLE => hold_seat(hub, state, who).await,
        _ => return false,
    }
    true
}

pub async fn join_lobby<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, who: SocketAddr) {
    let mut h = hub.lock().await;
    h.lobby.insert(who);
    let snap = msg::<K>("room_list", lobby_snapshot(&h));
    drop(h);
    state.send_to(who, snap);
}

pub async fn list_rooms<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, who: SocketAddr) {
    let h = hub.lock().await;
    let snap = msg::<K>("room_list", lobby_snapshot(&h));
    drop(h);
    state.send_to(who, snap);
}

pub async fn create_room<K: RoomKind>(
    hub: &RoomHub<K>,
    state: &AppState,
    who: SocketAddr,
    data: Option<&Value>,
) {
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        if h.is_committed(who) {
            err1::<K>(state, who, "already_committed");
            return;
        }
        if h.rooms.len() >= MAX_ROOMS {
            evict_abandoned(&mut h);
        }
        if h.rooms.len() >= MAX_ROOMS {
            err1::<K>(state, who, "too_many_rooms");
            return;
        }
        let id = h.next_id;
        h.next_id += 1;
        let name = data
            .and_then(|d| d.get("room_name"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(40).collect::<String>())
            .unwrap_or_else(|| K::default_room_name(id));
        let options = K::parse_options(data);
        let pname = nickname(data).unwrap_or_else(|| "玩家1".to_string()); // host = seat 0 → 顯示玩家1
        h.rooms.insert(
            id,
            Room {
                id,
                name,
                invite: new_invite(),
                players: vec![Player::new(pname, who)],
                options,
                state: RoomState::Waiting,
            },
        );
        h.conn_room.insert(who, id);
        outbox.push((who, msg::<K>("room_created", json!({ "room_id": id }))));
        push_seat_token(&h.rooms[&id], who, &mut outbox);
        push_room_update(&h.rooms[&id], &mut outbox);
        push_lobby_update(&h, &mut outbox);
    }
    flush(state, outbox);
}

fn new_invite() -> String {
    Uuid::new_v4().simple().to_string()[..10].to_string()
}

/// `join_room` 的目標：大廳列表帶 `room_id`，邀請連結帶 `invite`。
fn find_room<K: RoomKind>(h: &RoomHubInner<K>, data: Option<&Value>) -> Result<u64, &'static str> {
    let get = |key: &str| data.and_then(|d| d.get(key));
    if let Some(invite) = get("invite").and_then(|v| v.as_str()) {
        return h
            .rooms
            .values()
            .find(|r| r.invite == invite)
            .map(|r| r.id)
            .ok_or("room_not_found");
    }
    get("room_id").and_then(|v| v.as_u64()).ok_or("bad_room_id")
}

pub async fn join_room<K: RoomKind>(
    hub: &RoomHub<K>,
    state: &AppState,
    who: SocketAddr,
    data: Option<&Value>,
) {
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        if h.is_committed(who) {
            err1::<K>(state, who, "already_committed");
            return;
        }
        let room_id = match find_room(&h, data) {
            Ok(id) => id,
            Err(e) => {
                err1::<K>(state, who, e);
                return;
            }
        };
        let nick = nickname(data);
        match h.rooms.get_mut(&room_id) {
            None => {
                err1::<K>(state, who, "room_not_found");
                return;
            }
            Some(room) => {
                if !matches!(room.state, RoomState::Waiting) {
                    err1::<K>(state, who, "already_started");
                    return;
                }
                if room.is_full() {
                    err1::<K>(state, who, "room_full");
                    return;
                }
                let seat = room.players.len();
                let name = nick.unwrap_or_else(|| format!("玩家{}", seat + 1));
                room.players.push(Player::new(name, who));
            }
        }
        h.conn_room.insert(who, room_id);
        push_seat_token(&h.rooms[&room_id], who, &mut outbox);
        push_room_update(&h.rooms[&room_id], &mut outbox);
        push_lobby_update(&h, &mut outbox);
    }
    flush(state, outbox);
}

pub async fn leave_room<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, who: SocketAddr) {
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        remove_from_room(&mut h, who, &mut outbox);
    }
    flush(state, outbox);
}

pub async fn handle_disconnect<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, who: SocketAddr) {
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        h.lobby.remove(&who);
        if !K::RESUMABLE {
            remove_from_room(&mut h, who, &mut outbox);
        }
    }
    flush(state, outbox);
    if K::RESUMABLE {
        hold_seat(hub, state, who).await;
    }
}

/// 房間滿額時先清掉「所有人都斷線」的房：座位保留讓沒人的房多活幾分鐘，不能因此擋住別人開房。
fn evict_abandoned<K: RoomKind>(h: &mut RoomHubInner<K>) {
    h.rooms.retain(|_, r| r.online().next().is_some());
}

/// host 開局：`start_check` → `setup` 建對局狀態 → 轉 Playing → `on_started` 推開局訊息 → 大廳更新。
/// 任一步失敗把 reason 回給 host，房維持等待中。`on_started` 拿到的房已是 Playing。
pub async fn start_game<K: RoomKind>(
    hub: &RoomHub<K>,
    state: &AppState,
    who: SocketAddr,
    setup: impl FnOnce(&Room<K>) -> Result<K::Playing, &'static str>,
    on_started: impl FnOnce(&Room<K>, &mut Vec<(SocketAddr, String)>),
) {
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        let room_id = match start_check(&h, who) {
            Ok(id) => id,
            Err(e) => {
                err1::<K>(state, who, e);
                return;
            }
        };
        let room = h.rooms.get_mut(&room_id).unwrap();
        let playing = match setup(room) {
            Ok(p) => p,
            Err(e) => {
                err1::<K>(state, who, e);
                return;
            }
        };
        room.state = RoomState::Playing(playing);
        // 還在看上一局結果的人也直接進新局：等每個人都按的話，有人走開就卡死全房
        for p in &mut room.players {
            p.result = None;
        }
        on_started(room, &mut outbox);
        push_lobby_update(&h, &mut outbox);
    }
    flush(state, outbox);
}

// ---- 房內狀態工具 ----

/// 這條連線的 (room_id, seat)，不分等待中或對局中。
fn seat_in_hub<K: RoomKind>(h: &RoomHubInner<K>, who: SocketAddr) -> Option<(u64, usize)> {
    let &room_id = h.conn_room.get(&who)?;
    Some((room_id, h.rooms.get(&room_id)?.seat_of(who)?))
}

/// 取得 (room_id, seat)，限對局中的房。
pub fn playing_seat<K: RoomKind>(h: &RoomHubInner<K>, who: SocketAddr) -> Option<(u64, usize)> {
    let (room_id, seat) = seat_in_hub(h, who)?;
    matches!(h.rooms[&room_id].state, RoomState::Playing(_)).then_some((room_id, seat))
}

/// host 開局前置檢查，通過回 room_id。
pub fn start_check<K: RoomKind>(h: &RoomHubInner<K>, who: SocketAddr) -> Result<u64, &'static str> {
    let Some(&room_id) = h.conn_room.get(&who) else {
        return Err("not_in_room");
    };
    // conn_room 與 rooms 在同一把鎖下同步增刪，理論上查得到；查不到一樣當作不在房內，不 panic 拖垮整個 hub
    let Some(room) = h.rooms.get(&room_id) else {
        return Err("not_in_room");
    };
    if room.seat_of(who) != Some(HOST_SEAT) {
        return Err("not_host");
    }
    if !room.can_start() {
        return Err("cannot_start");
    }
    Ok(room_id)
}

/// 對局結束但不解散：原班人馬回到等待房，可以再開一局。
/// `results[seat]` 是該座位接回時要補看的結局，最後一則（`game_over`）現在就送。
pub fn finish_game<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    room_id: u64,
    results: Vec<Vec<String>>,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    let Some(room) = h.rooms.get_mut(&room_id) else {
        return;
    };
    room.state = RoomState::Waiting;
    for (seat, result) in results.into_iter().enumerate() {
        if let (Some(addr), Some(m)) = (room.addr_of(seat), result.last()) {
            outbox.push((addr, m.clone()));
        }
        room.players[seat].result = Some(result);
    }
    push_room_update(room, outbox);
    push_lobby_update(h, outbox);
}

/// 看完結局、回到等待房。
async fn play_again<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, who: SocketAddr) {
    let mut outbox = Vec::new();
    mark_back(&mut *hub.lock().await, who, &mut outbox);
    flush(state, outbox);
}

fn mark_back<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    who: SocketAddr,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    let Some((room_id, seat)) = seat_in_hub(h, who) else {
        return;
    };
    let Some(room) = h.rooms.get_mut(&room_id) else {
        return;
    };
    if room.players[seat].result.take().is_some() {
        push_room_update(room, outbox);
    }
}

/// 對局結束解散房：移除房與所有連線對應，推大廳更新。
pub fn dissolve_room<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    room_id: u64,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    if let Some(room) = h.rooms.remove(&room_id) {
        for (_, p) in room.online() {
            h.conn_room.remove(&p);
        }
        push_lobby_update(h, outbox);
    }
}

/// 離開房：等待中移除玩家（host 離開＝解散）；對局中＝中止整局並解散。
pub fn remove_from_room<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    who: SocketAddr,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    if let Some((room_id, seat)) = seat_in_hub(h, who) {
        remove_seat(h, room_id, seat, outbox);
    }
}

/// 移除一個座位（主動離開，或斷線保留逾時）。
fn remove_seat<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    room_id: u64,
    seat: usize,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    let Some(room) = h.rooms.get_mut(&room_id) else {
        return;
    };
    let playing = matches!(room.state, RoomState::Playing(_));

    if playing || seat == HOST_SEAT {
        // 中止整局 / host 解散 → 通知其餘並解散
        let reason = if playing { "aborted" } else { "host_left" };
        let m = msg::<K>("room_closed", json!({ "reason": reason }));
        for (_, p) in room.online().filter(|&(s, _)| s != seat) {
            outbox.push((p, m.clone()));
        }
        dissolve_room(h, room_id, outbox);
    } else {
        // 等待中的非 host 玩家離開：移除座位（後面的人往前遞補，座位號會變）
        let left = room.players.remove(seat);
        if let Conn::Online(addr) = left.conn {
            h.conn_room.remove(&addr);
        }
        push_room_update(&h.rooms[&room_id], outbox);
        push_lobby_update(h, outbox);
    }
}

// ---- 斷線保留座位與接回（`K::RESUMABLE`）----

/// 連線斷了：座位標成離線並通知其他人。回傳逾時檢查要用的資料，`None` = 不在房內。
fn detach<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    who: SocketAddr,
    outbox: &mut Vec<(SocketAddr, String)>,
) -> Option<Hold> {
    let (room_id, seat) = seat_in_hub(h, who)?;
    h.conn_room.remove(&who);
    let room = h.rooms.get_mut(&room_id)?;
    let since = Instant::now();
    room.players[seat].conn = Conn::Offline(since);
    push_presence(room, outbox);
    Some(Hold::new(room, seat, since))
}

/// 保留時間到了還沒回來就移除座位。回傳 true = 這次斷線處理完了，不必再看。
///
/// 用 token＋斷線時刻認人：這段期間座位號可能遞補過，也可能回來後又斷一次（那次有自己的計時）。
/// 對局中斷線、期間對局結束的，改用等待房的期限（從發現時起算）：
/// 沿用對局中的 5 分鐘會讓房主一直不能再開一局。
fn check_hold<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    hold: &mut Hold,
    now: Instant,
    outbox: &mut Vec<(SocketAddr, String)>,
) -> bool {
    let Some(room) = h.rooms.get(&hold.room_id) else {
        return true;
    };
    let Some(seat) = room
        .players
        .iter()
        .position(|p| p.token == hold.token && p.conn == Conn::Offline(hold.since))
    else {
        return true;
    };
    if matches!(room.state, RoomState::Waiting) {
        hold.deadline = hold.deadline.min(now + WAITING_GRACE);
    }
    if now < hold.deadline {
        return false;
    }
    remove_seat(h, hold.room_id, seat, outbox);
    true
}

struct Hold {
    room_id: u64,
    token: String,
    since: Instant,
    deadline: Instant,
}

impl Hold {
    fn new<K: RoomKind>(room: &Room<K>, seat: usize, since: Instant) -> Self {
        let grace = match room.state {
            RoomState::Waiting => WAITING_GRACE,
            RoomState::Playing(_) => PLAYING_GRACE,
        };
        Hold {
            room_id: room.id,
            token: room.players[seat].token.clone(),
            since,
            deadline: since + grace,
        }
    }
}

/// 前端切離遊戲頁也走這裡（`detach_room`）：共用的 socket 還開著，但人已經看不到對局。
async fn hold_seat<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, who: SocketAddr) {
    let mut outbox = Vec::new();
    let hold = {
        let mut h = hub.lock().await;
        detach(&mut h, who, &mut outbox)
    };
    flush(state, outbox);
    if let Some(hold) = hold {
        watch_hold(hub, state, hold);
    }
}

/// 離線座位的逾時計時，到期或本人回來就結束。
fn watch_hold<K: RoomKind>(hub: &RoomHub<K>, state: &AppState, mut hold: Hold) {
    let (hub, state) = (hub.clone(), state.clone());
    tokio::spawn(async move {
        loop {
            let left = hold.deadline.saturating_duration_since(Instant::now());
            tokio::time::sleep(left.min(HOLD_POLL)).await;
            let mut outbox = Vec::new();
            let done = check_hold(
                &mut *hub.lock().await,
                &mut hold,
                Instant::now(),
                &mut outbox,
            );
            flush(&state, outbox);
            if done {
                return;
            }
        }
    });
}

/// 用座位憑證接回原座位。原連線還掛著（手機換網路，server 要等 Pong 逾時才知道）就直接頂掉；
/// 同一條連線重送等於重新索取目前畫面，不驚動其他人。
fn resume<K: RoomKind>(
    h: &mut RoomHubInner<K>,
    who: SocketAddr,
    token: &str,
    outbox: &mut Vec<(SocketAddr, String)>,
) -> Result<(), &'static str> {
    let (room_id, seat) = h
        .rooms
        .values()
        .find_map(|r| Some((r.id, r.players.iter().position(|p| p.token == token)?)))
        .ok_or("resume_failed")?;
    let current = seat_in_hub(h, who);
    if current.is_some_and(|c| c != (room_id, seat)) {
        return Err("already_committed");
    }
    if current.is_none() {
        let room = h.rooms.get_mut(&room_id).ok_or("resume_failed")?;
        let old = std::mem::replace(&mut room.players[seat].conn, Conn::Online(who));
        h.conn_room.insert(who, room_id);
        if let Conn::Online(addr) = old {
            h.conn_room.remove(&addr);
            outbox.push((
                addr,
                msg::<K>("room_closed", json!({ "reason": "taken_over" })),
            ));
        }
    }
    let room = &h.rooms[&room_id];
    // room_update 只補給回來的人；其他人由 push_presence 通知
    outbox.push((who, room_update_for(room, seat)));
    K::push_resume(room, seat, who, outbox);
    for m in room.players[seat].result.iter().flatten() {
        outbox.push((who, m.clone()));
    }
    if current.is_none() {
        push_presence(room, outbox);
    } else {
        outbox.push((who, presence_msg(room)));
    }
    Ok(())
}

async fn resume_room<K: RoomKind>(
    hub: &RoomHub<K>,
    state: &AppState,
    who: SocketAddr,
    data: Option<&Value>,
) {
    let token = data
        .and_then(|d| d.get("token"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mut outbox = Vec::new();
    let result = resume(&mut *hub.lock().await, who, token, &mut outbox);
    if let Err(e) = result {
        err1::<K>(state, who, e);
    }
    flush(state, outbox);
}

fn presence_msg<K: RoomKind>(room: &Room<K>) -> String {
    let offline: Vec<usize> = (0..room.players.len())
        .filter(|&s| room.addr_of(s).is_none())
        .collect();
    msg::<K>("presence", json!({ "offline": offline }))
}

/// 有人斷線或回來：等待中會影響 `can_start`，所以連 `room_update` 一起送。
fn push_presence<K: RoomKind>(room: &Room<K>, outbox: &mut Vec<(SocketAddr, String)>) {
    if matches!(room.state, RoomState::Waiting) {
        push_room_update(room, outbox);
    }
    broadcast_to_room(room, presence_msg(room), outbox);
}

#[cfg(test)]
mod tests;
