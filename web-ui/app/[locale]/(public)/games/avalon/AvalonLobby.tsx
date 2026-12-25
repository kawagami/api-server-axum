import { useState } from 'react';
import { useTranslations } from 'use-intl';
import { RotateCcw } from 'lucide-react';
import { NRoomLobby } from '../_shared/NRoomLobby';
import { minPlayersFor, type RoomSummary, type RoomOptions } from './avalon-types';

export function AvalonLobby({
    onCreate, onReturn, onJoinInvite, ...props
}: {
    connecting: boolean;
    rooms: RoomSummary[];
    notice: string | null;
    onCreate: (roomName: string, nickname: string, options: RoomOptions) => void;
    onJoin: (roomId: number, nickname: string) => void;
    /** 這台裝置有還沒結束的座位（新開的分頁）才給 */
    onReturn?: () => void;
    /** 從邀請連結進來才給 */
    onJoinInvite?: (nickname: string) => void;
}) {
    const t = useTranslations('Avalon');
    const [mordred, setMordred] = useState(false);
    const [oberon, setOberon] = useState(false);

    return (
        <NRoomLobby
            namespace="Avalon"
            {...props}
            invite={onJoinInvite && { title: t('invited'), action: t('joinInvite'), onJoin: onJoinInvite }}
            banner={onReturn && (
                <button type="button" onClick={onReturn}
                    className="flex items-center justify-center gap-2 rounded-lg border border-primary-600 px-4 py-3 font-medium text-primary-700 transition-colors hover:bg-primary-50 dark:text-primary-300 dark:hover:bg-primary-950">
                    <RotateCcw className="h-5 w-5" />{t('returnToRoom')}
                </button>
            )}
            onCreate={(roomName, nickname) => onCreate(roomName, nickname, { mordred, oberon })}
            createOptions={
                // 只寫角色名沒人看得懂是什麼，補標題與一句效果說明
                <fieldset className="flex flex-col gap-1.5 text-sm text-neutral-600 dark:text-neutral-300">
                    <legend className="mb-1 text-xs text-neutral-500 dark:text-neutral-400">{t('optRolesLabel')}</legend>
                    <label className="flex items-start gap-2 py-1">
                        <input type="checkbox" className="mt-1 size-4" checked={mordred} onChange={e => setMordred(e.target.checked)} />
                        <span>{t('optMordred')}<span className="block text-xs text-neutral-500 dark:text-neutral-400">{t('optMordredHint')}</span></span>
                    </label>
                    <label className="flex items-start gap-2 py-1">
                        <input type="checkbox" className="mt-1 size-4" checked={oberon} onChange={e => setOberon(e.target.checked)} />
                        <span>{t('optOberon')}<span className="block text-xs text-neutral-500 dark:text-neutral-400">{t('optOberonHint')}</span></span>
                    </label>
                    {/* 壞人名額依人數固定（5–6 人只有 2 個，已被刺客＋莫甘娜佔滿），選了開不了局要先講 */}
                    {(mordred || oberon) && (
                        <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{t('optNeedPlayers', { n: minPlayersFor({ mordred, oberon }) })}</p>
                    )}
                </fieldset>
            }
        />
    );
}
