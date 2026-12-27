import { useId, type CSSProperties } from 'react';
import { useTranslations } from 'use-intl';
import { Check, Crown, ThumbsDown, ThumbsUp, WifiOff } from 'lucide-react';
import { WoodDefs } from '../_shared/BoardWood';
import { AvalonCrest } from './AvalonCrest';
import type { AvalonPhase, PlayerInfo, VoteResultData } from './avalon-types';

/// 座位怎麼點：組隊（隊長挑隊員）、刺殺（刺客挑目標）、不能點
export type SeatMode = 'team' | 'assassin' | null;

const TABLE_PX = 400; // 桌面 svg 的 viewBox 邊長（木紋濾鏡的頻率是以 user unit 計，太小紋路會消失）

export function AvalonTable({
    players, mySeat, leader, team, picked, target, votes, phase, round, results, sizes, failsRequired, rejects,
    mode, marching, offline, seatName, onSeat,
}: {
    players: PlayerInfo[];
    mySeat: number;
    leader: number | null;
    team: number[];      // 已提名（投票／任務中）的隊伍
    picked: number[];    // 隊長正在挑、還沒送出的隊員
    target: number | null;
    votes: VoteResultData | null;
    phase: AvalonPhase | undefined;
    round: number;
    results: boolean[];
    sizes: number[];
    failsRequired: number[];
    rejects: number;
    mode: SeatMode;
    marching: boolean;   // 任務進行中：隊員的紋章移到桌中央
    offline: number[];   // 斷線中的座位
    seatName: (seat: number) => string;
    onSeat: (seat: number) => void;
}) {
    const t = useTranslations('Avalon');
    const uid = useId();
    const id = (name: string) => `${uid}-${name}`;
    const n = players.length;
    const assassinating = phase === 'assassinate';
    const seatAngle = (seat: number) => (Math.PI / 2) + ((seat - mySeat) * 2 * Math.PI) / n;

    return (
        <div className="relative mx-auto aspect-square w-full max-w-[min(460px,max(58svh,320px))] desk:max-w-[min(460px,calc(100svh-380px))]">
            {/* 桌緣銅框 */}
            <div className={`absolute inset-[15.5%] rounded-full bg-linear-to-br from-amber-300 via-amber-800 to-amber-950 shadow-2xl transition-shadow ${assassinating ? 'shadow-red-700/70' : 'shadow-black'}`} />
            {/* 桌面：深色木紋圓桌，刺殺階段整張壓暗泛紅 */}
            <div className="absolute inset-[17%] overflow-hidden rounded-full">
                <svg viewBox={`0 0 ${TABLE_PX} ${TABLE_PX}`} className="block h-full w-full" aria-hidden="true">
                    <defs><WoodDefs id={id} /></defs>
                    <rect width={TABLE_PX} height={TABLE_PX} fill={`url(#${id('wood')})`} />
                    <rect width={TABLE_PX} height={TABLE_PX} filter={`url(#${id('grain')})`} opacity={0.45} />
                    <rect width={TABLE_PX} height={TABLE_PX} fill={`url(#${id('vignette')})`} />
                    <circle cx={TABLE_PX / 2} cy={TABLE_PX / 2} r={TABLE_PX / 2 - 10} fill="none" stroke="#4a3418" strokeOpacity={0.35} strokeWidth={3} />
                    <rect width={TABLE_PX} height={TABLE_PX} fill="#2a1405" opacity={0.6} />
                </svg>
                <div className={`absolute inset-0 bg-radial from-red-950/30 to-black/70 transition-opacity duration-700 ${assassinating ? 'opacity-100' : 'opacity-0'}`} />

                {/* 桌面中央：任務軌 + 否決軌 */}
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                    <div className="flex gap-1.5 sm:gap-2">
                        {sizes.map((sz, i) => {
                            const done = i < results.length;
                            const success = done ? results[i] : null;
                            const current = !done && i === round && phase !== 'game_over';
                            const twoFails = failsRequired[i] >= 2;
                            return (
                                <div key={i} title={twoFails ? t('twoFails') : undefined}
                                    aria-label={`${t('questN', { n: i + 1 })}：${sz}${success === true ? ` ${t('questSuccess')}` : success === false ? ` ${t('questFail')}` : ''}${twoFails ? `（${t('twoFails')}）` : ''}`}
                                    className={`relative flex size-8 items-center justify-center rounded-full border-2 text-sm font-bold shadow-md sm:size-10 sm:text-base ${success === true ? 'piece-flip border-primary-200 bg-primary-700 text-white'
                                        : success === false ? 'piece-flip border-red-300 bg-red-700 text-white'
                                            : current ? 'border-amber-200 bg-amber-100/90 text-amber-950 ring-2 ring-amber-300'
                                                : 'border-amber-700 bg-neutral-900/80 text-amber-100'}`}>
                                    {sz}
                                    {twoFails && (
                                        <span className="absolute -right-1.5 -bottom-1.5 rounded-full bg-red-800 px-1 text-[10px] leading-4 font-bold text-white">×2</span>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    {/* 否決軌：連續否決第 5 次壞人直接勝 */}
                    <div className="flex items-center gap-1.5" aria-label={t('rejects', { n: rejects })}>
                        {Array.from({ length: 5 }, (_, i) => (
                            <span key={i} className={`size-3 rounded-full border ${i < rejects
                                ? 'border-amber-200 bg-amber-500'
                                : i === 4 ? 'border-red-500 bg-red-900/60' : 'border-amber-600/70 bg-black/40'}`} />
                        ))}
                    </div>
                </div>
            </div>

            {/* 投票代幣：表決中每人面前都蓋一枚（後端不說誰投了，所以不分已投未投），結果出來同時翻開。
                排成橫寬的橢圓、上緣壓平：上面要讓開名牌，下面要讓開皇冠，左右要讓開任務軌。朗讀由座位鈕的文字負責 */}
            {(votes || phase === 'team_vote') && players.map(p => {
                const angle = seatAngle(p.seat);
                const vote = votes?.votes.find(v => v.seat === p.seat);
                const Mark = vote?.approve ? ThumbsUp : ThumbsDown;
                return (
                    <span key={p.seat} aria-hidden="true"
                        style={{ left: `${50 + 31.5 * Math.cos(angle)}%`, top: `${48.5 + Math.max(-18, 25.5 * Math.sin(angle))}%` }}
                        className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 perspective-near min-[375px]:size-7 sm:size-9">
                        <span className={`avalon-flip relative block h-full w-full ${vote ? 'rotate-y-180' : ''}`}>
                            <span className="absolute inset-0 flex items-center justify-center rounded-full border-2 border-amber-300 bg-linear-to-br from-amber-600 to-amber-950 shadow-md backface-hidden">
                                <span className="size-2/5 rotate-45 border border-amber-200/80" />
                            </span>
                            {vote && (
                                <span className={`absolute inset-0 flex rotate-y-180 items-center justify-center rounded-full border-2 text-white shadow-md backface-hidden ${vote.approve ? 'border-green-300 bg-green-700' : 'border-red-300 bg-red-700'}`}>
                                    <Mark className="size-1/2" />
                                </span>
                            )}
                        </span>
                    </span>
                );
            })}

            {/* 出征：隊員的紋章從座位走到桌面中央下方集合。5 面也要塞在左右兩枚代幣之間，所以略微交疊 */}
            {marching && team.map((seat, i) => {
                const angle = seatAngle(seat);
                const from = { '--from-x': `${50 + 41 * Math.cos(angle)}%`, '--from-y': `${47 + 41 * Math.sin(angle)}%` } as CSSProperties;
                return (
                    <span key={seat} aria-hidden="true"
                        style={{ ...from, left: `${50 + (i - (team.length - 1) / 2) * 6.5}%`, top: '64%', animationDelay: `${i * 90}ms` }}
                        className="avalon-march pointer-events-none absolute w-[8%] -translate-x-1/2 -translate-y-1/2">
                        <AvalonCrest seat={seat} className="w-full text-primary-300 drop-shadow-md" />
                    </span>
                );
            })}

            {/* 座位：自己固定在正下方，其餘順時針排 */}
            {players.map(p => {
                const angle = seatAngle(p.seat);
                const left = 50 + 41 * Math.cos(angle);
                const top = 50 + 41 * Math.sin(angle);
                const me = p.seat === mySeat;
                const isLeader = leader === p.seat;
                const inTeam = team.includes(p.seat);
                const isPicked = picked.includes(p.seat);
                const isTarget = target === p.seat;
                const vote = votes?.votes.find(v => v.seat === p.seat);
                const away = offline.includes(p.seat);
                const selectable = mode === 'team' || (mode === 'assassin' && !me);
                const name = seatName(p.seat);
                const label = [
                    name, me ? `（${t('youTag')}）` : '',
                    isLeader ? ` ${t('seatLeader')}` : '', inTeam || isPicked ? ` ${t('seatInTeam')}` : '',
                    away ? ` ${t('seatOffline')}` : '',
                    vote ? ` ${vote.approve ? t('approve') : t('reject')}` : '',
                ].join('');
                return (
                    <button key={p.seat} type="button" disabled={!selectable}
                        onClick={() => onSeat(p.seat)}
                        aria-pressed={selectable ? (mode === 'team' ? isPicked : isTarget) : undefined}
                        aria-label={label}
                        style={{ left: `${left}%`, top: `${top}%` }}
                        className={`group absolute flex w-20 -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 ${selectable ? 'cursor-pointer' : 'cursor-default'}`}>
                        <span className={`relative block h-12 w-11 transition-transform sm:h-13 sm:w-12 ${selectable ? 'group-hover:scale-110' : ''}`}>
                            <AvalonCrest seat={p.seat} dashed={isPicked && !inTeam} className={`h-full w-full transition-opacity duration-500 ${isTarget ? 'text-red-500 drop-shadow-[0_0_6px_var(--color-red-500)]'
                                : inTeam || isPicked ? 'text-primary-400 drop-shadow-[0_0_6px_var(--color-primary-400)]'
                                    : me ? 'text-amber-300 drop-shadow-md' : 'text-neutral-300 drop-shadow-md'} ${marching && inTeam ? 'opacity-35' : ''}`} />
                            {/* 座位號留著：沒填暱稱時大家都叫「玩家N」，聊天時也靠號碼互相指稱 */}
                            <span className={`absolute -right-1.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full border text-xs font-bold ${me ? 'border-amber-200 bg-amber-700 text-white' : 'border-neutral-400 bg-neutral-950 text-neutral-100'}`}>{p.seat + 1}</span>
                            {isLeader && <Crown className="absolute -top-3.5 left-1/2 h-5 w-5 -translate-x-1/2 fill-amber-400 text-amber-400" />}
                            {(inTeam || isPicked) && (
                                <span className={`absolute -bottom-0.5 -left-1.5 flex size-5 items-center justify-center rounded-full border border-primary-200 bg-primary-700 text-white ${isPicked && !inTeam ? 'opacity-70' : ''}`}>
                                    <Check className="h-3 w-3" strokeWidth={3} />
                                </span>
                            )}
                            {away && (
                                <span className="absolute -top-2 -right-2.5 flex size-6 items-center justify-center rounded-full border-2 border-neutral-900 bg-amber-600 text-white shadow">
                                    <WifiOff className="h-3 w-3" />
                                </span>
                            )}
                        </span>
                        <span className={`max-w-full truncate rounded bg-black/65 px-1.5 text-xs ${me ? 'font-bold text-amber-300' : 'text-neutral-100'}`}>
                            {me ? t('youTag') : name}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}
