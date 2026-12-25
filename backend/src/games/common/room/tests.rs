use super::*;
use crate::games::avalon::hub::AvalonRoom;
use crate::games::avalon::{engine, roles::Options};

type Hub = RoomHubInner<AvalonRoom>;
type Outbox = Vec<(SocketAddr, String)>;

fn addr(port: u16) -> SocketAddr {
    SocketAddr::from(([127, 0, 0, 1], port))
}

/// 一間 5 人房，連線是 port 1..=5。
fn hub(playing: bool) -> Hub {
    let mut h = Hub::default();
    let players: Vec<Player> = (1..=5)
        .map(|p| Player::new(format!("P{p}"), addr(p)))
        .collect();
    for p in 1..=5 {
        h.conn_room.insert(addr(p), 7);
    }
    let state = if playing {
        RoomState::Playing(engine::setup(5, Options::default()).unwrap())
    } else {
        RoomState::Waiting
    };
    h.rooms.insert(
        7,
        Room {
            id: 7,
            name: "r".into(),
            players,
            options: Options::default(),
            state,
        },
    );
    h
}

fn to(outbox: &Outbox, who: SocketAddr) -> Vec<Value> {
    outbox
        .iter()
        .filter(|(a, _)| *a == who)
        .map(|(_, m)| serde_json::from_str(m).unwrap())
        .collect()
}

fn find(msgs: &[Value], typ: &str) -> Option<Value> {
    msgs.iter()
        .find(|m| m["type"] == typ)
        .map(|m| m["data"].clone())
}

#[test]
fn disconnect_keeps_the_game_and_resume_restores_own_role() {
    let mut h = hub(true);
    let token = h.rooms[&7].players[2].token.clone();
    let mut out = Outbox::new();
    detach(&mut h, addr(3), &mut out).unwrap();

    assert!(to(&out, addr(3)).is_empty(), "舊位址不能再收到任何訊息");
    let presence = find(&to(&out, addr(1)), "presence").unwrap();
    assert_eq!(presence["offline"], json!([2]));

    let mut out = Outbox::new();
    resume(&mut h, addr(30), &token, &mut out).unwrap();
    let mine = to(&out, addr(30));
    let role = find(&mine, "role_assigned").unwrap();
    let RoomState::Playing(st) = &h.rooms[&7].state else {
        panic!("對局應該還在");
    };
    assert_eq!(role["your_seat"], 2);
    assert_eq!(role["your_role"], st.roles[2].as_str());
    assert_eq!(find(&mine, "phase_changed").unwrap()["acted"], false);
    assert_eq!(playing_seat(&h, addr(30)), Some((7, 2)));

    // 私有角色只能給本人
    for p in [1, 2, 4, 5] {
        assert!(find(&to(&out, addr(p)), "role_assigned").is_none());
    }
}

#[test]
fn seat_token_never_reaches_other_players() {
    let h = hub(false);
    let room = &h.rooms[&7];
    let mut out = Outbox::new();
    push_seat_token(room, addr(2), &mut out);
    push_room_update(room, &mut out);
    push_presence(room, &mut out);
    for (seat, p) in room.players.iter().enumerate() {
        for (a, m) in &out {
            assert!(!m.contains(&p.token) || (seat == 1 && *a == addr(2)));
        }
    }
}

#[test]
fn takeover_kicks_the_old_connection() {
    let mut h = hub(true);
    let token = h.rooms[&7].players[0].token.clone();
    let mut out = Outbox::new();
    resume(&mut h, addr(10), &token, &mut out).unwrap();
    let closed = find(&to(&out, addr(1)), "room_closed").unwrap();
    assert_eq!(closed["reason"], "taken_over");
    assert!(!h.is_committed(addr(1)));

    // 舊連線之後才斷線，不能影響已接回的座位
    assert!(detach(&mut h, addr(1), &mut Outbox::new()).is_none());
    assert_eq!(playing_seat(&h, addr(10)), Some((7, 0)));
}

#[test]
fn resume_rejects_bad_token_and_other_seat() {
    let mut h = hub(true);
    let other = h.rooms[&7].players[1].token.clone();
    let mut out = Outbox::new();
    for bad in ["", "nope"] {
        assert_eq!(resume(&mut h, addr(9), bad, &mut out), Err("resume_failed"));
    }
    assert_eq!(
        resume(&mut h, addr(1), &other, &mut out),
        Err("already_committed")
    );
    assert!(out.is_empty());
}

#[test]
fn expire_only_counts_the_latest_disconnect() {
    let mut h = hub(true);
    let token = h.rooms[&7].players[1].token.clone();
    let first = detach(&mut h, addr(2), &mut Outbox::new()).unwrap();
    resume(&mut h, addr(20), &token, &mut Outbox::new()).unwrap();
    std::thread::sleep(Duration::from_millis(2));
    let second = detach(&mut h, addr(20), &mut Outbox::new()).unwrap();

    expire(&mut h, &first, &mut Outbox::new());
    assert!(
        h.rooms.contains_key(&7),
        "前一次斷線的計時不能踢掉回來過的人"
    );

    let mut out = Outbox::new();
    expire(&mut h, &second, &mut out);
    assert!(h.rooms.is_empty() && h.conn_room.is_empty());
    assert_eq!(
        find(&to(&out, addr(1)), "room_closed").unwrap()["reason"],
        "aborted"
    );
}

#[test]
fn waiting_room_holds_seat_blocks_start_then_drops() {
    let mut h = hub(false);
    assert!(h.rooms[&7].can_start());
    let hold = detach(&mut h, addr(4), &mut Outbox::new()).unwrap();
    assert_eq!(hold.grace, WAITING_GRACE);
    assert!(!h.rooms[&7].can_start(), "有人離線不能開局");

    // 前面的人離開、座位遞補後，逾時仍要移除對的人
    remove_from_room(&mut h, addr(2), &mut Outbox::new());
    expire(&mut h, &hold, &mut Outbox::new());
    let names: Vec<&str> = h.rooms[&7]
        .players
        .iter()
        .map(|p| p.name.as_str())
        .collect();
    assert_eq!(names, ["P1", "P3", "P5"]);
}

#[test]
fn abandoned_rooms_give_way_when_full() {
    let mut h = hub(true);
    evict_abandoned(&mut h);
    assert_eq!(h.rooms.len(), 1);
    for p in 1..=5 {
        detach(&mut h, addr(p), &mut Outbox::new());
    }
    evict_abandoned(&mut h);
    assert!(h.rooms.is_empty());
}
