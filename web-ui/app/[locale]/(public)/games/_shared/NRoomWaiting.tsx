import type { ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { Crown, Play, LogOut, WifiOff } from 'lucide-react';
import { GameNotice } from './GameNotice';
import type { NRoomUpdate } from './n-room-wire';

/**
 * N 人房開局前的等待畫面：房名＋離開、玩家列表、host 的開始鈕。
 * 文案取自遊戲自己的 namespace（leave / playersHeading / playerN / startGame / waitingHost）；
 * 人數不足的提示由呼叫端算好傳 `needPlayersLabel`（各遊戲的人數規則不同）。
 */
export function NRoomWaiting({
    namespace, room, iAmHost, connected = true, notice, onStart, onLeave, needPlayersLabel, badges, footer, className,
}: {
    namespace: 'Avalon' | 'Farm';
    room: NRoomUpdate;
    iAmHost: boolean;
    /** 斷線接回中（阿瓦隆）：先不能開局 */
    connected?: boolean;
    notice: string | null;
    onStart: () => void;
    onLeave: () => void;
    needPlayersLabel: string;
    /** 房名下方的選項標籤（阿瓦隆的特殊角色） */
    badges?: ReactNode;
    /** 最下方的延伸區（阿瓦隆的聊天） */
    footer?: ReactNode;
    className?: string;
}) {
    const t = useTranslations(namespace);
    const tl = useTranslations('GameLobby');

    return (
        <div className={`mx-auto flex w-full max-w-lg flex-col px-4 ${className ?? 'gap-4 py-6'}`}>
            <div className="flex items-center justify-between gap-2">
                <h1 className="truncate text-xl font-bold text-neutral-800 dark:text-neutral-100">{room.name}</h1>
                <button onClick={onLeave} className="flex flex-none items-center gap-1.5 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800">
                    <LogOut className="h-4 w-4" />{t('leave')}
                </button>
            </div>

            {notice && <GameNotice>{t(notice)}</GameNotice>}

            {badges}

            <div className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">
                    {t('playersHeading', { n: room.players.length })}
                </h2>
                <ul className="grid grid-cols-2 gap-2">
                    {room.players.map(p => (
                        <li key={p.seat} className={`flex items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-800 ${p.online === false ? 'opacity-60' : ''}`}>
                            {p.seat === room.host_seat && <Crown className="h-4 w-4 flex-none text-amber-700 dark:text-amber-400" />}
                            <span className="truncate text-neutral-700 dark:text-neutral-200">{p.name || t('playerN', { n: p.seat + 1 })}</span>
                            {p.online !== false && p.viewing_result && <span className="ml-auto flex-none text-xs text-neutral-500 dark:text-neutral-400">{tl('viewingResult')}</span>}
                            {p.online === false && <WifiOff aria-label={tl('offline')} className="ml-auto h-4 w-4 flex-none text-amber-700 dark:text-amber-400" />}
                        </li>
                    ))}
                </ul>
            </div>

            {iAmHost ? (
                <button
                    onClick={onStart}
                    disabled={!connected || !room.can_start}
                    className="flex items-center justify-center gap-2 rounded-lg bg-primary-700 px-4 py-3 font-medium text-white transition-colors hover:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                    <Play className="h-5 w-5" />{room.can_start ? t('startGame') : needPlayersLabel}
                </button>
            ) : (
                <p className="text-center text-sm text-neutral-500 dark:text-neutral-400">{t('waitingHost')}</p>
            )}

            {footer}
        </div>
    );
}
