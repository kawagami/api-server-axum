// 阿瓦隆 Avalon wire 型別（唯一契約：protocol/games-wire.md「三、阿瓦隆」）。
// N 人社交推理，與 2 人對戰框架無關，只共用 /ws + 信封 { game:"avalon", type, data }。

export const GAME = 'avalon';

export type AvalonRole =
    | 'merlin' | 'percival' | 'loyal_servant'      // 好人
    | 'assassin' | 'morgana' | 'mordred' | 'oberon' | 'minion'; // 壞人

export const EVIL_ROLES: ReadonlySet<AvalonRole> = new Set([
    'assassin', 'morgana', 'mordred', 'oberon', 'minion',
]);
export const GOOD_ROLES: ReadonlySet<AvalonRole> = new Set([
    'merlin', 'percival', 'loyal_servant',
]);

export type AvalonPhase = 'team_building' | 'team_vote' | 'quest' | 'assassinate' | 'game_over';

export interface RoomSummary { id: number; name: string; players: number; max: number; status: string; }
export interface PlayerInfo { seat: number; name: string; }
export interface RoomOptions { mordred?: boolean; oberon?: boolean; }

/// 這組特殊角色最少要幾人才能開局，**只給建房表單的提示用**（房還沒建，沒有 room_update 可看）。
/// 進了房一律看後端 `room_update.min_players` / `can_start`（權威是 backend avalon/hub.rs 的 `min_players`）。
/// 壞人固定有刺客＋莫甘娜，莫德雷／奧伯倫各再佔一個壞人名額；壞人數 5–6 人 2、7–9 人 3、10 人 4。
export function minPlayersFor(options: RoomOptions | undefined): number {
    const extra = (options?.mordred ? 1 : 0) + (options?.oberon ? 1 : 0);
    return extra === 0 ? 5 : extra === 1 ? 7 : 10;
}

// 下行 data 形狀
export interface RoomListData { rooms: RoomSummary[]; }
export interface RoomCreatedData { room_id: number; }
export interface RoomUpdateData {
    room_id: number; name: string; host_seat: number;
    players: PlayerInfo[]; options: RoomOptions;
    /// 後端已把特殊角色的人數門檻算進去，前端照用
    can_start: boolean; min_players: number;
}
export interface RoomClosedData { reason: string; }
// ⚠️ 逐人私有，絕不外送 / 不渲染給他人
export interface RoleAssignedData {
    your_seat: number; your_role: AvalonRole; known: number[];
    n: number; sizes: number[]; players: PlayerInfo[];
    /// 各輪需幾張失敗票任務才失敗（7 人以上第 4 輪 = 2）
    fails_required: number[];
}
export interface PhaseChangedData {
    phase: AvalonPhase; leader: number; round: number; quest_size: number;
    results: boolean[]; rejects: number; team: number[];
}
export interface TeamProposedData { team: number[]; leader: number; }
export interface VoteResultData { votes: { seat: number; approve: boolean }[]; approved: boolean; }
export interface QuestResultData { round: number; fails: number; success: boolean; }
export interface GameOverData { winner: 'good' | 'evil' | null; reason: string; roles: { seat: number; role: AvalonRole }[]; }
export interface ChatData { seat: number; name: string; text: string; }
export interface ChatEntry extends ChatData { id: number; } // 前端加流水號當 key
export interface ErrorData { reason: string; }
