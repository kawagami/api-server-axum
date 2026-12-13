"use client";

import { NRoomLobby } from '../_shared/NRoomLobby';
import type { RoomSummary } from './farm-types';

export function FarmLobby(props: {
    connecting: boolean;
    rooms: RoomSummary[];
    notice: string | null;
    onCreate: (roomName: string, nickname: string) => void;
    onJoin: (roomId: number, nickname: string) => void;
}) {
    return <NRoomLobby namespace="Farm" {...props} />;
}
