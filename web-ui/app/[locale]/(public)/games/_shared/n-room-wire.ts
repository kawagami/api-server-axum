// N 人房（阿瓦隆、農場）共用的大廳／房間 wire 型別（契約：protocol/games-wire.md）。
// 2 人對戰框架的型別在 wire.ts，兩套房間生命週期不同，不混用。

export interface RoomSummary { id: number; name: string; players: number; max: number; status: string; }
/** `online` / `viewing_result`（還在看上一局結局）只有 `room_update` 帶；目前只有阿瓦隆會有 false / true */
export interface PlayerInfo { seat: number; name: string; online?: boolean; viewing_result?: boolean; }
export interface RoomListData { rooms: RoomSummary[]; }
export interface RoomCreatedData { room_id: number; }
export interface RoomClosedData { reason: string; }
export interface ErrorData { reason: string; }

/** `room_update` 的共用欄位；各遊戲再 extends 自己的欄位 */
export interface NRoomUpdate {
    room_id: number; name: string; invite: string; host_seat: number; players: PlayerInfo[];
    /// 人數門檻（含遊戲選項造成的額外門檻）由後端算好，前端照用
    can_start: boolean; min_players: number;
}
