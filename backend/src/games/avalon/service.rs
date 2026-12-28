//! 阿瓦隆 WS 串接：私有角色推送 / 階段機 / 投票 / 任務 / 刺客 / chat / 斷線接回的補送。
//!
//! 信封 `{ game:"avalon", type, data }`。角色資訊**逐座位私有推送**（各人看到不同 `known`）。
//! 大廳 / 房間共通指令（join_lobby / list_rooms / create_room / join_room / leave_room /
//! resume_room / play_again / detach_room）走 `common::room` 泛型框架。

use std::net::SocketAddr;

use serde_json::{json, Value};

use super::engine::{self, AvalonState, Phase};
use super::hub::{AvalonHub, AvalonHubInner, AvalonRoom, Room, RoomState};
use super::roles::{self, Alignment};
use crate::games::common::room;
use crate::state::AppState;

pub async fn handle(hub: &AvalonHub, state: &AppState, who: SocketAddr, value: &Value) {
    let data = value.get("data");
    let Some(typ) = value.get("type").and_then(|v| v.as_str()) else {
        return;
    };
    if room::handle_common(hub, state, who, typ, data).await {
        return;
    }
    match typ {
        "start_game" => {
            room::start_game(
                hub,
                state,
                who,
                |r| engine::setup(r.players.len(), r.options),
                announce_start,
            )
            .await
        }
        "chat" => chat(hub, state, who, data).await,
        "propose_team" => propose_team(hub, state, who, data).await,
        "team_vote" => team_vote(hub, state, who, data).await,
        "quest_card" => quest_card(hub, state, who, data).await,
        "assassinate" => assassinate(hub, state, who, data).await,
        _ => {}
    }
}

fn msg(typ: &str, data: Value) -> String {
    room::msg::<AvalonRoom>(typ, data)
}

fn err1(state: &AppState, who: SocketAddr, reason: &str) {
    room::err1::<AvalonRoom>(state, who, reason);
}

// ---- 開局 ----

/// 開局推送：先逐座位私有推 `role_assigned`（自己的角色 + known），再公開 `phase_changed`。
/// 順序是協定的一部分（前端 `your_seat` 只從前者取），同一批 outbox 送出故有保證。
fn announce_start(room: &Room, outbox: &mut Vec<(SocketAddr, String)>) {
    let RoomState::Playing(st) = &room.state else {
        return;
    };
    for (seat, p) in room.online() {
        outbox.push((p, msg("role_assigned", role_payload(room, st, seat))));
    }
    broadcast_phase(room, outbox);
}

/// 某個座位自己的角色資訊。**私有**：只能送給坐在 `seat` 的人。
fn role_payload(room: &Room, st: &AvalonState, seat: usize) -> Value {
    let n = room.players.len();
    let players: Vec<Value> = room
        .players
        .iter()
        .enumerate()
        .map(|(i, p)| json!({ "seat": i, "name": p.name }))
        .collect();
    // 各輪需幾張失敗票才算任務失敗（7 人以上第 4 輪 = 2）；整局固定，跟 sizes 一起開局給，前端只拿來顯示
    let fails_required: Vec<usize> = (0..st.sizes.len())
        .map(|r| roles::fails_required(n, r))
        .collect();
    json!({
        "your_seat": seat,
        "your_role": st.roles[seat].as_str(),
        "known": roles::known_seats(&st.roles, seat),
        "n": n,
        "sizes": st.sizes,
        "fails_required": fails_required,
        "players": players,
    })
}

/// 斷線的人接回對局：補送他自己的角色與目前階段。
/// `resume` 帶上次投票結果，`acted` 是這個階段他是否已經投票／出牌 —— 沒有這兩個，
/// 前端會讓已經投過的人再投一次，也看不到離線期間誰投了什麼。
pub(super) fn push_resume(
    room: &Room,
    seat: usize,
    who: SocketAddr,
    outbox: &mut Vec<(SocketAddr, String)>,
) {
    let RoomState::Playing(st) = &room.state else {
        return;
    };
    for m in seat_view(room, st, seat) {
        outbox.push((who, m));
    }
}

/// 某個座位目前看到的對局（私有角色＋階段）。
fn seat_view(room: &Room, st: &AvalonState, seat: usize) -> [String; 2] {
    let mut role = role_payload(room, st, seat);
    role["resume"] = json!({
        "last_vote": engine::last_vote(st).map(|t| vote_payload(&t)),
    });
    let mut phase = phase_payload(st);
    phase["acted"] = json!(engine::has_acted(st, seat));
    [msg("role_assigned", role), msg("phase_changed", phase)]
}

fn vote_payload(tally: &engine::VoteTally) -> Value {
    let votes: Vec<Value> = tally
        .votes
        .iter()
        .map(|(s, a)| json!({ "seat": s, "approve": a }))
        .collect();
    json!({ "votes": votes, "approved": tally.approved })
}

async fn chat(hub: &AvalonHub, state: &AppState, who: SocketAddr, data: Option<&Value>) {
    let text = data
        .and_then(|d| d.get("text"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    if text.is_empty() {
        return;
    }
    let text: String = text.chars().take(500).collect();
    let mut outbox = Vec::new();
    {
        let h = hub.lock().await;
        let Some(&room_id) = h.conn_room.get(&who) else {
            return;
        };
        let room = h.rooms.get(&room_id).unwrap();
        let Some(seat) = room.seat_of(who) else {
            return;
        };
        room::broadcast_to_room(
            room,
            msg(
                "chat",
                json!({ "seat": seat, "name": room.players[seat].name, "text": text }),
            ),
            &mut outbox,
        );
    }
    room::flush(state, outbox);
}

// ---- 對局動作 ----

async fn propose_team(hub: &AvalonHub, state: &AppState, who: SocketAddr, data: Option<&Value>) {
    let team: Vec<usize> = match data.and_then(|d| d.get("team")).and_then(|v| v.as_array()) {
        Some(arr) => arr
            .iter()
            .filter_map(|x| x.as_u64().map(|u| u as usize))
            .collect(),
        None => {
            err1(state, who, "bad_team");
            return;
        }
    };
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        let Some((room_id, seat)) = room::playing_seat(&h, who) else {
            err1(state, who, "not_in_game");
            return;
        };
        let room = h.rooms.get_mut(&room_id).unwrap();
        let RoomState::Playing(st) = &mut room.state else {
            return;
        };
        if let Err(e) = engine::propose_team(st, seat, &team) {
            err1(state, who, e);
            return;
        }
        room::broadcast_to_room(
            room,
            msg("team_proposed", json!({ "team": team, "leader": seat })),
            &mut outbox,
        );
        broadcast_phase(room, &mut outbox);
    }
    room::flush(state, outbox);
}

async fn team_vote(hub: &AvalonHub, state: &AppState, who: SocketAddr, data: Option<&Value>) {
    let Some(approve) = data
        .and_then(|d| d.get("approve"))
        .and_then(|v| v.as_bool())
    else {
        err1(state, who, "bad_vote");
        return;
    };
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        let Some((room_id, seat)) = room::playing_seat(&h, who) else {
            err1(state, who, "not_in_game");
            return;
        };
        let room = h.rooms.get_mut(&room_id).unwrap();
        let RoomState::Playing(st) = &mut room.state else {
            return;
        };
        match engine::team_vote(st, seat, approve) {
            Err(e) => {
                err1(state, who, e);
                return;
            }
            Ok(None) => {} // 尚未投完，靜默
            Ok(Some(tally)) => {
                room::broadcast_to_room(
                    room,
                    msg("vote_result", vote_payload(&tally)),
                    &mut outbox,
                );
                push_transition(&mut h, room_id, &mut outbox);
            }
        }
    }
    room::flush(state, outbox);
}

async fn quest_card(hub: &AvalonHub, state: &AppState, who: SocketAddr, data: Option<&Value>) {
    let Some(success) = data
        .and_then(|d| d.get("success"))
        .and_then(|v| v.as_bool())
    else {
        err1(state, who, "bad_card");
        return;
    };
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        let Some((room_id, seat)) = room::playing_seat(&h, who) else {
            err1(state, who, "not_in_game");
            return;
        };
        let room = h.rooms.get_mut(&room_id).unwrap();
        let RoomState::Playing(st) = &mut room.state else {
            return;
        };
        match engine::quest_card(st, seat, success) {
            Err(e) => {
                err1(state, who, e);
                return;
            }
            Ok(None) => {}
            Ok(Some(tally)) => {
                let m = msg(
                    "quest_result",
                    json!({
                        "round": tally.round, "fails": tally.fails, "success": tally.success,
                    }),
                );
                room::broadcast_to_room(room, m, &mut outbox);
                push_transition(&mut h, room_id, &mut outbox);
            }
        }
    }
    room::flush(state, outbox);
}

async fn assassinate(hub: &AvalonHub, state: &AppState, who: SocketAddr, data: Option<&Value>) {
    let Some(target) = data
        .and_then(|d| d.get("target"))
        .and_then(|v| v.as_u64())
        .map(|u| u as usize)
    else {
        err1(state, who, "bad_target");
        return;
    };
    let mut outbox = Vec::new();
    {
        let mut h = hub.lock().await;
        let Some((room_id, seat)) = room::playing_seat(&h, who) else {
            err1(state, who, "not_in_game");
            return;
        };
        let room = h.rooms.get_mut(&room_id).unwrap();
        let RoomState::Playing(st) = &mut room.state else {
            return;
        };
        if let Err(e) = engine::assassinate(st, seat, target) {
            err1(state, who, e);
            return;
        }
        push_transition(&mut h, room_id, &mut outbox); // phase 已 GameOver → 推 game_over + 回等待房
    }
    room::flush(state, outbox);
}

// ---- 階段推送 ----

fn phase_str(p: Phase) -> &'static str {
    match p {
        Phase::TeamBuilding => "team_building",
        Phase::TeamVote => "team_vote",
        Phase::Quest => "quest",
        Phase::Assassinate => "assassinate",
        Phase::GameOver => "game_over",
    }
}

fn phase_payload(st: &AvalonState) -> Value {
    json!({
        "phase": phase_str(st.phase),
        "leader": st.leader,
        "round": st.round,
        "quest_size": st.sizes.get(st.round).copied().unwrap_or(0),
        "results": st.results,
        "rejects": st.rejects,
        "team": st.team,
    })
}

fn broadcast_phase(room: &Room, outbox: &mut Vec<(SocketAddr, String)>) {
    if let RoomState::Playing(st) = &room.state {
        room::broadcast_to_room(room, msg("phase_changed", phase_payload(st)), outbox);
    }
}

/// 動作後依 phase 推 phase_changed，或 GameOver → 推 game_over（含全角色揭露）並回到等待房。
fn push_transition(h: &mut AvalonHubInner, room_id: u64, outbox: &mut Vec<(SocketAddr, String)>) {
    let room = h.rooms.get(&room_id).unwrap();
    let RoomState::Playing(st) = &room.state else {
        return;
    };
    if st.phase == Phase::GameOver {
        let roles_reveal: Vec<Value> = st
            .roles
            .iter()
            .enumerate()
            .map(|(i, r)| json!({ "seat": i, "role": r.as_str() }))
            .collect();
        let winner = match st.winner {
            Some(Alignment::Good) => json!("good"),
            Some(Alignment::Evil) => json!("evil"),
            None => Value::Null,
        };
        let m = msg(
            "game_over",
            json!({
                "winner": winner, "reason": st.reason, "roles": roles_reveal, "target": st.target,
            }),
        );
        let results = (0..room.players.len())
            .map(|seat| {
                let mut view = seat_view(room, st, seat).to_vec();
                view.push(m.clone());
                view
            })
            .collect();
        room::finish_game(h, room_id, results, outbox);
    } else {
        broadcast_phase(room, outbox);
    }
}
