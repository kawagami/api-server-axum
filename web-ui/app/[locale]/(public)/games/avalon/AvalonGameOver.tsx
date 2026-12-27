import { useEffect, useEffectEvent } from 'react';
import { useTranslations } from 'use-intl';
import { LogOut, RotateCcw, Swords } from 'lucide-react';
import Image from '@/runtime/image';
import { sound } from '../_shared/sound';
import { EVIL_ROLES, type GameOverData } from './avalon-types';
import { ROLE_ART, SCENE_ART } from './role-art';

/// 結局遮罩（不可關閉，只能再來一局或回大廳，所以不走 Modal）。出現時依自己陣營播勝利／失敗音效，角色逐列揭露
export function AvalonGameOver({ gameOver, isGood, mySeat, seatName, onBack, onAgain }: {
    gameOver: GameOverData;
    isGood: boolean;
    mySeat: number;
    seatName: (seat: number) => string;
    onBack: () => void;
    /** 房間已經解散（房主走了）就不給 */
    onAgain?: () => void;
}) {
    const t = useTranslations('Avalon');
    const won = gameOver.winner !== null && (gameOver.winner === 'good') === isGood;

    const playEnd = useEffectEvent(() => {
        if (gameOver.winner === null) sound.gameOver();
        else if (won) sound.win();
        else sound.lose();
    });
    useEffect(() => { playEnd(); }, []);

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-900/80 p-4 backdrop-blur-xs">
            <div role="dialog" aria-modal="true" aria-label={t('title')}
                className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-neutral-800">
                {/* 高度跟著螢幕縮：手機橫放時要留空間給名單與按鈕 */}
                <div className="animate-fade-in relative flex h-[clamp(8rem,34svh,15.5rem)] flex-none flex-col justify-end bg-linear-to-b from-neutral-600 to-neutral-800 text-center text-white">
                    {gameOver.winner !== null && <Image src={SCENE_ART[gameOver.winner]} alt="" fill loading="eager" className="object-cover" />}
                    <div className="relative bg-linear-to-t from-black/90 via-black/65 to-transparent px-5 pt-10 pb-3">
                    <h2 className="text-3xl font-bold">
                        {gameOver.winner === 'good' ? t('goodWins') : gameOver.winner === 'evil' ? t('evilWins') : t('draw')}
                    </h2>
                    <p className="mt-1 text-sm opacity-90">{t(`reason_${gameOver.reason}`)}</p>
                    {gameOver.winner !== null && (
                        <p className="mt-1 text-lg font-semibold">{won ? t('youWin') : t('youLose')}</p>
                    )}
                    </div>
                </div>
                <ul className="flex min-h-0 flex-col gap-1 overflow-y-auto p-4 text-sm">
                    {gameOver.roles.map((r, i) => {
                        const evil = EVIL_ROLES.has(r.role);
                        return (
                            <li key={r.seat} style={{ animationDelay: `${150 + i * 90}ms`, animationFillMode: 'both' }}
                                className={`animate-fade-in flex items-center justify-between rounded-md px-2 py-1.5 odd:bg-neutral-100 dark:odd:bg-neutral-700 ${r.seat === mySeat ? 'font-bold' : ''}`}>
                                <span>{seatName(r.seat)}{r.seat === mySeat && `（${t('youTag')}）`}</span>
                                <span className={`flex flex-none items-center gap-2 ${evil ? 'text-red-600 dark:text-red-400' : 'text-primary-700 dark:text-primary-300'}`}>
                                    {r.seat === gameOver.target && <Swords role="img" aria-label={t('strikeMark')} className="h-4 w-4 text-red-600 dark:text-red-400" />}
                                    {t(`role_${r.role}`)}
                                    <Image src={ROLE_ART[r.role].face} alt="" width={40} height={40} loading="eager"
                                        className={`size-10 rounded-full border-2 ${evil ? 'border-red-700' : 'border-amber-400'}`} />
                                </span>
                            </li>
                        );
                    })}
                </ul>
                <div className="flex flex-col gap-2 p-4 pt-0">
                    {!onAgain && <p role="status" className="text-center text-sm text-neutral-500 dark:text-neutral-400">{t('closed_host_left')}</p>}
                    <div className="flex gap-3">
                        <button onClick={onBack} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-neutral-300 px-3 font-medium text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-neutral-600 dark:text-neutral-300 dark:hover:bg-neutral-700">
                            <LogOut className="h-4 w-4" />{t('backToLobby')}
                        </button>
                        {onAgain && (
                            <button onClick={onAgain} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-primary-700 px-3 font-medium text-white transition-colors hover:bg-primary-800">
                                <RotateCcw className="h-4 w-4" />{t('playAgain')}
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
