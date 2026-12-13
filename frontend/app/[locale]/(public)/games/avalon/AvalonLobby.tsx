"use client";

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { NRoomLobby } from '../_shared/NRoomLobby';
import { minPlayersFor, type RoomSummary, type RoomOptions } from './avalon-types';

export function AvalonLobby({
    onCreate, ...props
}: {
    connecting: boolean;
    rooms: RoomSummary[];
    notice: string | null;
    onCreate: (roomName: string, nickname: string, options: RoomOptions) => void;
    onJoin: (roomId: number, nickname: string) => void;
}) {
    const t = useTranslations('Avalon');
    const [mordred, setMordred] = useState(false);
    const [oberon, setOberon] = useState(false);

    return (
        <NRoomLobby
            namespace="Avalon"
            {...props}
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
