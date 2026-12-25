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
            invite: new_invite(),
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

/// 5 人都看到結局後的房：結局訊息以座位區分，方便認人。
fn finished() -> (Hub, Outbox) {
    let mut h = hub(true);
    let results = (0..5).map(|s| vec![format!("role{s}"), format!("over{s}")]);
    let mut out = Outbox::new();
    finish_game(&mut h, 7, results.collect(), &mut out);
    (h, out)
}

fn raw(outbox: &Outbox, who: SocketAddr) -> Vec<&str> {
    outbox
        .iter()
        .filter(|(a, m)| *a == who && !m.starts_with('{'))
        .map(|(_, m)| m.as_str())
        .collect()
}

#[test]
fn finished_game_returns_to_a_startable_room() {
    let (mut h, out) = finished();
    assert_eq!(raw(&out, addr(2)), ["over1"]);
    assert!(h.rooms[&7].can_start());

    mark_back(&mut h, addr(2), &mut Outbox::new());
    let snap = room_snapshot(&h.rooms[&7]);
    assert_eq!(snap["players"][1]["viewing_result"], false);
    assert_eq!(snap["players"][2]["viewing_result"], true);
}

#[test]
fn result_survives_disconnect_and_seat_shift() {
    let (mut h, _) = finished();
    let token = h.rooms[&7].players[3].token.clone();
    detach(&mut h, addr(4), &mut Outbox::new()).unwrap();
    remove_from_room(&mut h, addr(2), &mut Outbox::new());

    let mut out = Outbox::new();
    resume(&mut h, addr(40), &token, &mut out).unwrap();
    assert_eq!(
        raw(&out, addr(40)),
        ["role3", "over3"],
        "要看到自己的，不是遞補後那個座位的"
    );
    assert!(raw(&out, addr(1)).is_empty());

    // 按過「再來一局」就不再補看
    mark_back(&mut h, addr(40), &mut Outbox::new());
    let mut out = Outbox::new();
    resume(&mut h, addr(40), &token, &mut out).unwrap();
    assert!(raw(&out, addr(40)).is_empty());
}

#[test]
fn invite_finds_only_its_own_room() {
    let h = hub(false);
    let find = |v: Value| find_room(&h, Some(&v));
    assert_eq!(find(json!({ "invite": h.rooms[&7].invite })), Ok(7));
    assert_eq!(find(json!({ "invite": "7" })), Err("room_not_found"));
    assert_eq!(find(json!({ "room_id": 7 })), Ok(7));
    assert_eq!(find(json!({})), Err("bad_room_id"));
}
