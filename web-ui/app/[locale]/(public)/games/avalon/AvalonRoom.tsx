import { useTranslations } from 'use-intl';
import { NRoomWaiting } from '../_shared/NRoomWaiting';
import { AvalonChat } from './AvalonChat';
import { AvalonInvite } from './AvalonInvite';
import { AvalonReconnecting } from './AvalonReconnecting';
import type { ChatEntry, RoomUpdateData } from './avalon-types';

const BADGE = 'rounded-full bg-primary-100 px-2 py-0.5 text-primary-700 dark:bg-primary-900 dark:text-primary-200';

export function AvalonRoom({
    room, iAmHost, connected, chat, notice, onStart, onLeave, onChat,
}: {
    room: RoomUpdateData;
    iAmHost: boolean;
    connected: boolean;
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
            connected={connected}
            notice={notice}
            onStart={onStart}
            onLeave={onLeave}
            needPlayersLabel={room.players.some(p => p.online === false) && room.players.length >= room.min_players
                ? t('waitOffline') : t('needMorePlayers', { n: room.min_players })}
            // 聊天要吃滿剩餘高度，容器改成整屏高；螢幕太矮（手機橫放）就撐開改整頁捲，不然會蓋到頁尾
            className="h-[calc(100svh-120px)] min-h-fit gap-3 py-4"
            badges={<>
                {!connected && <AvalonReconnecting />}
                <AvalonInvite invite={room.invite} roomName={room.name} />
                {(room.options?.mordred || room.options?.oberon) && <div className="flex gap-2 text-xs">
                    {room.options?.mordred && <span className={BADGE}>{t('optMordred')}</span>}
                    {room.options?.oberon && <span className={BADGE}>{t('optOberon')}</span>}
                </div>}
            </>}
            // 絕對定位：訊息再多也不會把上面的 min-h-fit 撐高，由聊天框自己捲
            footer={<div className="relative min-h-36 flex-1"><div className="absolute inset-0 flex flex-col"><AvalonChat chat={chat} connected={connected} onSend={onChat} /></div></div>}
        />
    );
}
