import { useAvalonRoom, type UseAvalonRoom } from './useAvalonRoom';
import { AvalonLobby } from './AvalonLobby';
import { AvalonRoom } from './AvalonRoom';
import { AvalonPlay } from './AvalonPlay';
import { AvalonScene, ScenePanel } from './AvalonScene';

export default function AvalonGame() {
    const room = useAvalonRoom();
    const fails = room.uiPhase === 'playing' ? room.gamePhase?.results.filter(ok => !ok).length ?? 0 : 0;
    return <AvalonScene fails={fails}><AvalonPhaseView room={room} /></AvalonScene>;
}

function AvalonPhaseView({ room }: { room: UseAvalonRoom }) {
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
