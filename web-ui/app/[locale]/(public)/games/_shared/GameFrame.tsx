import { useEffect, useState } from 'react';
import { useTranslations } from 'use-intl';
import { ArrowLeft, Flag, Volume2, VolumeX } from 'lucide-react';
import { Clock } from './Clock';
import { Lobby } from './Lobby';
import { sound } from './sound';
import type { UseGameRoom } from './useGameRoom';

function fmtDuration(ms: number): string {
    const total = Math.round(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
}

// 對局外框（時鐘 + 盤位 + 控制 + 結束遮罩），大廳系列委派 Lobby。
// 文案走 GameLobby namespace；各遊戲提供 title / 側標籤 / dot 配色 / reason 文字 / 盤面節點。
export function GameFrame({
    room, title, rules, intro, sides, sideLabel, sideDotClass, reasonLabel, board, extraStatus, extraControls,
}: {
    room: UseGameRoom;
    title: string;
    rules: string[];
    intro?: React.ReactNode;         // 大廳下方的固定說明（GameIntro）；配對中與等對手時不顯示
    sides: readonly [string, string];
    sideLabel: (side: string) => string;
    sideDotClass: (side: string) => string;
    reasonLabel: (reason: string) => string;
    board: React.ReactNode;
    extraStatus?: React.ReactNode;   // 例如象棋將軍提示
    extraControls?: React.ReactNode; // 例如圍棋 pass 鈕（置於控制列）
}) {
    const t = useTranslations('GameLobby');
    const [muted, setMuted] = useState(sound.isMuted);
    // 認輸要按兩次：第一次只上膛（字樣變「再按一次認輸」），3 秒沒再按自動取消；手機上一碰就輸太容易誤觸
    const [resignArmed, setResignArmed] = useState(false);
    useEffect(() => {
        if (!resignArmed) return;
        const id = setTimeout(() => setResignArmed(false), 3000);
        return () => clearTimeout(id);
    }, [resignArmed]);
    const { phase, myColor, turn, clock, clockAt, result, shake, moveError, actions } = room;

    if (phase === 'connecting' || phase === 'lobby' || phase === 'queued' || phase === 'hosting') {
        return (
            <>
                <Lobby
                    phase={phase}
                    title={title}
                    rules={rules}
                    tables={room.tables}
                    queuePos={room.queuePos}
                    hostedTableId={room.hostedTableId}
                    notice={room.notice}
                    onQuickMatch={actions.quickMatch}
                    onCreateTable={actions.createTable}
                    onJoinTable={actions.joinTable}
                    onLeaveQueue={actions.leaveQueue}
                    onCancelHost={actions.cancelHost}
                />
                {(phase === 'connecting' || phase === 'lobby') && intro}
            </>
        );
    }

    const oppColor = sides[0] === myColor ? sides[1] : sides[0];
    const myTurn = phase === 'playing' && turn === myColor;

    const toggleMute = () => {
        const next = !muted;
        setMuted(next);
        sound.setMuted(next);
    };

    const resultTitle = !result ? '' : result.winner === null ? t('draw') : result.winner === myColor ? t('win') : t('lose');

    return (
        // px-3：main 沒有左右留白，不加的話手機上時鐘列與按鈕頂到螢幕邊緣（大廳同一個問題，見 Lobby.tsx）
        <div className="mx-auto flex h-[calc(100svh-120px)] w-full max-w-xl flex-col items-center gap-3 overflow-hidden px-3 py-2 lg:max-w-2xl xl:max-w-3xl">
            {/* 對手時鐘（上） */}
            <div className="w-full flex-none">
                <Clock
                    label={t('opponent')}
                    dotClass={sideDotClass(oppColor)}
                    baseMs={clock[oppColor]}
                    baseAt={clockAt}
                    running={phase === 'playing' && turn !== myColor}
                />
            </div>

            {/* 盤面 */}
            <div className={['relative flex min-h-0 w-full flex-1 items-center justify-center [container-type:size]', shake ? 'animate-[shake_0.4s]' : ''].join(' ')}>
                {board}

                {phase === 'over' && result && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg bg-neutral-900/80 px-6 text-center backdrop-blur-xs">
                        <p className="text-2xl font-bold text-neutral-50">{resultTitle}</p>
                        <p className="text-sm text-neutral-300">{reasonLabel(result.reason)}</p>
                        <p className="text-xs text-neutral-300">
                            {t('movesCount', { count: room.moveCount })}
                            {room.durationMs !== null && ` · ${t('duration', { time: fmtDuration(room.durationMs) })}`}
                        </p>
                        {room.moveLog.length > 0 && (
                            <p className="max-w-full truncate font-mono text-xs text-neutral-300">
                                {t('lastMoves')}：{room.moveLog.join('  ')}
                            </p>
                        )}
                        <button
                            onClick={actions.backToLobby}
                            className="mt-2 flex items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-800"
                        >
                            {/* 這顆是回大廳（backToLobby），不是跟同一個對手再下一局，字樣別寫成「再來一局」 */}
                            <ArrowLeft className="h-4 w-4" />{t('backToLobby')}
                        </button>
                    </div>
                )}
            </div>

            {/* 我方時鐘（下）＋ 控制 */}
            <div className="flex w-full flex-none items-center gap-2 sm:gap-3">
                <div className="min-w-0 flex-1">
                    <Clock
                        label={`${t('you')}（${sideLabel(myColor)}）`}
                        dotClass={sideDotClass(myColor)}
                        baseMs={clock[myColor]}
                        baseAt={clockAt}
                        running={myTurn}
                    />
                </div>
                <button
                    onClick={toggleMute}
                    aria-label={muted ? t('soundOn') : t('soundOff')}
                    className="rounded-lg border border-neutral-200 p-2 text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                    {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                </button>
                {phase === 'playing' && extraControls}
                {phase === 'playing' && (
                    <button
                        onClick={() => {
                            if (!resignArmed) { setResignArmed(true); return; }
                            setResignArmed(false);
                            actions.resign();
                        }}
                        className={resignArmed
                            ? 'flex items-center gap-2 whitespace-nowrap rounded-lg border border-red-600 bg-red-600 px-3 py-2 text-sm text-white transition-colors hover:bg-red-700'
                            : 'flex items-center gap-2 whitespace-nowrap rounded-lg border border-red-300 px-3 py-2 text-sm text-red-600 transition-colors hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950'}
                    >
                        <Flag className="hidden h-4 w-4 sm:block" />{resignArmed ? t('resignConfirm') : t('resign')}
                    </button>
                )}
            </div>

            {/* 狀態提示 */}
            <p aria-live="polite" className="flex-none text-sm text-neutral-500 dark:text-neutral-400">
                {/* 對局結束後不再顯示上一步的錯誤（否則結局畫面下方還掛著「這個子不能這樣走」） */}
                {moveError && phase === 'playing'
                    ? <span className="font-medium text-red-600 dark:text-red-400">{t(moveError)}</span>
                    : phase === 'playing' && (myTurn ? t('yourTurn') : t('opponentTurn'))}
                {extraStatus}
            </p>
        </div>
    );
}
