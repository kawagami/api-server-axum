"use client";

import { useTranslations } from 'next-intl';
import { NRoomWaiting } from '../_shared/NRoomWaiting';
import { AvalonChat } from './AvalonChat';
import type { ChatEntry, RoomUpdateData } from './avalon-types';

const BADGE = 'rounded-full bg-primary-100 px-2 py-0.5 text-primary-700 dark:bg-primary-900 dark:text-primary-200';

export function AvalonRoom({
    room, iAmHost, chat, notice, onStart, onLeave, onChat,
}: {
    room: RoomUpdateData;
    iAmHost: boolean;
    notice: string | null;
    chat: ChatEntry[];
    onStart: () => void;
    onLeave: () => void;
    onChat: (text: string) => void;
}) {
    const t = useTranslations('Avalon');

    return (
        <NRoomWaiting
            namespace="Avalon"
            room={room}
            iAmHost={iAmHost}
            notice={notice}
            onStart={onStart}
            onLeave={onLeave}
            needPlayersLabel={t('needMorePlayers', { n: room.min_players })}
            // 聊天要吃滿剩餘高度，容器改成整屏高
            className="h-[calc(100svh-120px)] gap-3 py-4"
            badges={
                <div className="flex gap-2 text-xs">
                    {room.options?.mordred && <span className={BADGE}>{t('optMordred')}</span>}
                    {room.options?.oberon && <span className={BADGE}>{t('optOberon')}</span>}
                </div>
            }
            footer={<AvalonChat chat={chat} onSend={onChat} />}
        />
    );
}
