// 阿瓦隆 Avalon wire 型別（唯一契約：protocol/games-wire.md「三、阿瓦隆」）。
// N 人社交推理，與 2 人對戰框架無關，只共用 /ws + 信封 { game:"avalon", type, data }。

import type { NRoomUpdate, PlayerInfo } from '../_shared/n-room-wire';

export type { RoomSummary, PlayerInfo, RoomListData, RoomCreatedData, RoomClosedData, ErrorData } from '../_shared/n-room-wire';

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

export interface RoomOptions { mordred?: boolean; oberon?: boolean; }

/// 這組特殊角色最少要幾人才能開局，**只給建房表單的提示用**（房還沒建，沒有 room_update 可看）。
/// 進了房一律看後端 `room_update.min_players` / `can_start`（權威是 backend avalon/hub.rs 的 `min_players`）。
/// 壞人固定有刺客＋莫甘娜，莫德雷／奧伯倫各再佔一個壞人名額；壞人數 5–6 人 2、7–9 人 3、10 人 4。
export function minPlayersFor(options: RoomOptions | undefined): number {
    const extra = (options?.mordred ? 1 : 0) + (options?.oberon ? 1 : 0);
    return extra === 0 ? 5 : extra === 1 ? 7 : 10;
}

// 下行 data 形狀
/** `can_start` / `min_players` 已含特殊角色的人數門檻 */
export interface RoomUpdateData extends NRoomUpdate { options: RoomOptions; your_seat: number; }
// ⚠️ 逐人私有，絕不外送 / 不渲染給他人
export interface RoleAssignedData {
    your_seat: number; your_role: AvalonRole; known: number[];
    n: number; sizes: number[]; players: PlayerInfo[];
    /// 各輪需幾張失敗票任務才失敗（7 人以上第 4 輪 = 2）
    fails_required: number[];
    /// 只有斷線接回時才有：上一次投完的投票（還沒投過或投票中 = null）
    resume?: { last_vote: VoteResultData | null };
}
export interface PhaseChangedData {
    phase: AvalonPhase; leader: number; round: number; quest_size: number;
    results: boolean[]; rejects: number; team: number[];
    /// 只有斷線接回時才有：這個階段自己是否已經投票／出牌
    acted?: boolean;
}
export interface TeamProposedData { team: number[]; leader: number; }
export interface VoteResultData { votes: { seat: number; approve: boolean }[]; approved: boolean; }
export interface QuestResultData { round: number; fails: number; success: boolean; }
/// team = 這一輪出征的隊伍（前端記下的）：揭曉時下一位隊長可能已經提了新隊伍
export interface QuestResultView extends QuestResultData { team: number[]; }
export interface GameOverData { winner: 'good' | 'evil' | null; reason: string; roles: { seat: number; role: AvalonRole }[]; target: number | null; }
/// live = 當場看到結局（不是重連補送的），才播刺殺演出
export interface GameOverView extends GameOverData { live: boolean; }
/// 目前離線的座位（對局會等他們回來，後端逾時才中止）
export interface PresenceData { offline: number[]; }
export interface SeatTokenData { token: string; }
export interface ChatData { seat: number; name: string; text: string; }
export interface ChatEntry extends ChatData { id: number; } // 前端加流水號當 key
