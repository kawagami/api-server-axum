import { useTranslations } from 'use-intl';
import { useAvalonRoom, type UseAvalonRoom } from './useAvalonRoom';
import { AvalonLobby } from './AvalonLobby';
import { AvalonRoom } from './AvalonRoom';
import { AvalonPlay } from './AvalonPlay';
import { AvalonScene, ScenePanel } from './AvalonScene';
import { GameIntro, type GameIntroText } from '../_shared/GameIntro';

/** 部落格的玩法介紹 */
const GUIDE = '/blogs/1a48fed5-5d0e-4c09-934c-556096ed8b1f';

export default function AvalonGame() {
    const room = useAvalonRoom();
    const fails = room.uiPhase === 'playing' ? room.gamePhase?.results.filter(ok => !ok).length ?? 0 : 0;
    return <AvalonScene fails={fails}><AvalonPhaseView room={room} /></AvalonScene>;
}

function AvalonPhaseView({ room }: { room: UseAvalonRoom }) {
    const t = useTranslations('Avalon');
    if (room.uiPhase === 'connecting' || room.uiPhase === 'lobby') {
        return (
            <ScenePanel>
                <AvalonLobby
                    connecting={room.uiPhase === 'connecting'}
                    rooms={room.rooms}
                    notice={room.notice}
                    onReturn={room.canReturn ? room.actions.returnToRoom : undefined}
                    onJoinInvite={room.invite ? room.actions.joinInvite : undefined}
                    onCreate={room.actions.createRoom}
                    onJoin={room.actions.joinRoom}
                />
                <GameIntro rules={t.raw('rules') as string[]} intro={t.raw('intro') as GameIntroText} guideHref={GUIDE} />
            </ScenePanel>
        );
    }

    if (room.uiPhase === 'room' && room.room) {
        return (
            <ScenePanel>
                <AvalonRoom
                    room={room.room}
                    iAmHost={room.iAmHost}
                    connected={room.connected}
                    chat={room.chat}
                    notice={room.notice}
                    onStart={room.actions.startGame}
                    onLeave={room.actions.backToLobby}
                    onChat={room.actions.sendChat}
                />
            </ScenePanel>
        );
    }

    if (room.uiPhase === 'playing' && room.role) {
        return <AvalonPlay room={room} />;
    }

    return null;
}
