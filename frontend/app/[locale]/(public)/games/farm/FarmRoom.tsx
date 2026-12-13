"use client";

import { useTranslations } from 'next-intl';
import { NRoomWaiting } from '../_shared/NRoomWaiting';
import type { RoomUpdateData } from './farm-types';

export function FarmRoom({
    room, iAmHost, notice, onStart, onLeave,
}: {
    room: RoomUpdateData;
    iAmHost: boolean;
    notice: string | null;
    onStart: () => void;
    onLeave: () => void;
}) {
    const t = useTranslations('Farm');
    return (
        <NRoomWaiting
            namespace="Farm"
            room={room}
            iAmHost={iAmHost}
            notice={notice}
            onStart={onStart}
            onLeave={onLeave}
            needPlayersLabel={t('needPlayers')}
        />
    );
}
