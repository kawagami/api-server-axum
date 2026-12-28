import { useState, type ReactNode } from 'react';
import { useTranslations } from 'use-intl';
import { Loader2, Plus, LogIn, Users } from 'lucide-react';
import { HowToPlayButton } from './HowToPlay';
import { GameNotice } from './GameNotice';
import { loadNickname, saveNickname } from './nickname';
import type { RoomSummary } from './n-room-wire';

/**
 * N 人房的大廳：暱稱、建房、房列表。文案取自遊戲自己的 namespace
 * （lobbyTitle / connecting / title / rules / nickname / nicknamePlaceholder / roomNamePlaceholder /
 * createRoom / roomsHeading / noRooms / join / status_*）。
 * `createOptions` 給了就改成上下排的建房框，選項夾在房名與建立鈕之間（阿瓦隆的特殊角色）。
 */
export function NRoomLobby({
    namespace, connecting, rooms, notice, onCreate, onJoin, createOptions, banner, invite,
}: {
    namespace: 'Avalon' | 'Farm';
    connecting: boolean;
    rooms: RoomSummary[];
    notice: string | null;
    onCreate: (roomName: string, nickname: string) => void;
    onJoin: (roomId: number, nickname: string) => void;
    createOptions?: ReactNode;
    /** 暱稱欄上方（阿瓦隆的「回到剛才的房間」） */
    banner?: ReactNode;
    /** 從邀請連結進來：填完暱稱按一次就加入，不必在列表找房 */
    invite?: { title: string; action: string; onJoin: (nickname: string) => void };
}) {
    const t = useTranslations(namespace);
    const [nickname, setNickname] = useState(loadNickname);
    const [roomName, setRoomName] = useState('');

    if (connecting) {
        return (
            // 標題位置與連上後的大廳相同，連上時才不會從畫面中間跳到上面
            // min-h = 沒有房間時的大廳高度（有 createOptions 的阿瓦隆），連上時下方的 GameIntro 才不會往下跳
            <div className={`mx-auto flex w-full max-w-lg flex-col items-center gap-5 px-4 py-6 ${createOptions ? 'min-h-147.5' : ''}`}>
                <h1 className="text-center text-2xl font-bold text-neutral-800 dark:text-neutral-100">{t('lobbyTitle')}</h1>
                <Loader2 className="mt-10 h-10 w-10 animate-spin text-primary-500" />
                <p className="text-sm text-neutral-500 dark:text-neutral-400">{t('connecting')}</p>
            </div>
        );
    }

    const create = () => { saveNickname(nickname.trim()); onCreate(roomName.trim(), nickname.trim()); };
    const joinInvite = invite && (() => { saveNickname(nickname.trim()); invite.onJoin(nickname.trim()); });
    const roomNameInput = (
        <input
            value={roomName} onChange={e => setRoomName(e.target.value)} maxLength={40}
            placeholder={t('roomNamePlaceholder')}
            aria-label={t('roomNamePlaceholder')}
            className={`${createOptions ? '' : 'min-w-0 flex-1 '}rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-800 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100`}
        />
    );
    const createButton = (
        <button
            onClick={create}
            className={`flex ${createOptions ? 'justify-center' : 'flex-none'} items-center gap-2 rounded-lg bg-primary-700 px-4 py-2 font-medium text-white transition-colors hover:bg-primary-800`}
        >
            <Plus className="h-5 w-5" />{t('createRoom')}
        </button>
    );

    return (
        <div className="mx-auto flex w-full max-w-lg flex-col gap-5 px-4 py-6">
            <h1 className="text-center text-2xl font-bold text-neutral-800 dark:text-neutral-100">{t('lobbyTitle')}</h1>
            <HowToPlayButton title={t('title')} rules={t.raw('rules') as string[]} />

            {notice && <GameNotice>{t(notice)}</GameNotice>}
            {banner}
            {invite && <p className="text-center font-medium text-neutral-800 dark:text-neutral-100">{invite.title}</p>}

            <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-neutral-600 dark:text-neutral-300">{t('nickname')}</span>
                <input
                    value={nickname} onChange={e => setNickname(e.target.value)} maxLength={20}
                    onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) joinInvite?.(); }}
                    placeholder={t('nicknamePlaceholder')}
                    className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-800 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100"
                />
            </label>

            {invite && (
                <button type="button" onClick={joinInvite}
                    className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary-700 px-4 font-medium text-white transition-colors hover:bg-primary-800">
                    <LogIn className="h-5 w-5" />{invite.action}
                </button>
            )}

            {createOptions ? (
                <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
                    {roomNameInput}
                    {createOptions}
                    {createButton}
                </div>
            ) : (
                <div className="flex gap-2">
                    {roomNameInput}
                    {createButton}
                </div>
            )}

            <div className="flex flex-col gap-2">
                <h2 className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{t('roomsHeading')}</h2>
                {rooms.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-neutral-300 px-3 py-6 text-center text-sm text-neutral-500 dark:text-neutral-400 dark:border-neutral-700">
                        {t('noRooms')}
                    </p>
                ) : (
                    <ul className="flex flex-col gap-2">
                        {rooms.map(r => {
                            const joinable = r.status === 'waiting' && r.players < r.max;
                            return (
                                <li key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-800">
                                    <span className="flex items-center gap-2 truncate text-sm text-neutral-700 dark:text-neutral-200">
                                        <span className="truncate">{r.name}</span>
                                        <span className="flex flex-none items-center gap-1 text-xs text-neutral-500 dark:text-neutral-400">
                                            <Users className="h-3.5 w-3.5" />{r.players}/{r.max}
                                        </span>
                                    </span>
                                    <button
                                        onClick={() => { saveNickname(nickname.trim()); onJoin(r.id, nickname.trim()); }}
                                        disabled={!joinable}
                                        className="flex flex-none items-center gap-1.5 rounded-md bg-primary-700 px-3 py-1.5 text-sm text-white transition-colors hover:bg-primary-800 disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                        <LogIn className="h-4 w-4" />{joinable ? t('join') : t(`status_${r.status}`)}
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </div>
    );
}
