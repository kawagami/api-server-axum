import { useState } from 'react';
import { useTranslations } from 'use-intl';
import Image from '@/runtime/image';
import { Swords, WifiOff, Volume2, VolumeX } from 'lucide-react';
import { sound } from '../_shared/sound';
import { AvalonChat } from './AvalonChat';
import { AvalonReconnecting } from './AvalonReconnecting';
import { ConfirmTwiceButton } from '../_shared/ConfirmTwice';
import { AvalonGameOver } from './AvalonGameOver';
import { AvalonQuestReveal } from './AvalonQuestReveal';
import { AvalonStrike } from './AvalonStrike';
import { AvalonVoteVerdict } from './AvalonVoteVerdict';
import { RoleIntro, RolePeek } from './AvalonRoleCard';
import { VOTE_ART } from './role-art';
import { AvalonTable, type SeatMode } from './AvalonTable';
import { EVIL_ROLES, GOOD_ROLES, type GameOverView, type QuestResultView, type RoleAssignedData, type VoteResultData } from './avalon-types';
import { useActionAlert } from '../_shared/useActionAlert';
import { GameNotice } from '../_shared/GameNotice';
import type { UseAvalonRoom } from './useAvalonRoom';

export function AvalonPlay({ room }: { room: UseAvalonRoom }) {
    const t = useTranslations('Avalon');
    const tl = useTranslations('GameLobby');
    const { role, gamePhase, proposedTeam, voteResult, questResult, gameOver, chat, notice, voted, cardPlayed, offline, connected, actions } = room;

    const phase = gamePhase?.phase;
    const mySeat = role?.your_seat ?? -1;
    const myRole = role?.your_role;
    const isGood = !!myRole && GOOD_ROLES.has(myRole);
    const isLeader = gamePhase?.leader === mySeat;
    const team = proposedTeam?.team ?? gamePhase?.team ?? [];
    const onTeam = team.includes(mySeat);
    const isAssassin = myRole === 'assassin';
    const seatName = (s: number) => role?.players.find(p => p.seat === s)?.name || t('playerN', { n: s + 1 });

    const [muted, setMuted] = useState(() => sound.isMuted());

    // 隊長挑的隊員／刺客挑的目標：階段、隊長或輪次換了就清空（render 中調整 state，不用 effect）
    const phaseKey = `${phase}-${gamePhase?.leader}-${gamePhase?.round}`;
    const [selKey, setSelKey] = useState(phaseKey);
    const [picked, setPicked] = useState<number[]>([]);
    const [target, setTarget] = useState<number | null>(null);
    if (selKey !== phaseKey) {
        setSelKey(phaseKey);
        setPicked([]);
        setTarget(null);
    }

    // 開局身分揭示：每次 role_assigned 看一次（接回座位時補送的不看）
    const [introDone, setIntroDone] = useState<RoleAssignedData | null>(null);
    // 任務卡揭曉：每個 quest_result 播一次；播的時候結局遮罩先等著
    const [revealDone, setRevealDone] = useState<QuestResultView | null>(null);
    const revealing = !!questResult && questResult !== revealDone && !!role;

    // 翻票：每個 vote_result 播一次（重連補送的不播）。播完才換階段橫幅、才出結局，否則第 5 次否決看不到票
    const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [verdictDone, setVerdictDone] = useState<VoteResultData | null>(null);
    const verdict = !reduced && voteResult && voteResult !== verdictDone && voteResult !== role?.resume?.last_vote ? voteResult : null;
    // 刺殺演出：當場看到的才播
    const [strikeDone, setStrikeDone] = useState<GameOverView | null>(null);
    const strikeTarget = !reduced && gameOver?.live && gameOver !== strikeDone
        ? gameOver.roles.find(r => r.seat === gameOver.target) : undefined;

    // 輪到自己行動的提醒
    const alertKind = phase === 'team_building' && isLeader ? 'leader'
        : phase === 'team_vote' && !voted ? 'vote'
            : phase === 'quest' && onTeam && !cardPlayed ? 'quest'
                : phase === 'assassinate' && isAssassin ? 'assassin' : null;
    useActionAlert(
        alertKind && gamePhase ? `${alertKind}-${gamePhase.round}-${gamePhase.leader}-${gamePhase.rejects}` : null,
        alertKind ? t(`alert_${alertKind}`) : null,
        '⚔',
    );

    if (!role || !myRole) return null;

    // 小角色卡放不下長暱稱：帶座位號、名字截短（對得到桌上的座位就好）
    const shortName = (s: number) => {
        const chars = [...seatName(s)];
        return `${s + 1}\u00a0${chars.length > 5 ? `${chars.slice(0, 5).join('')}…` : chars.join('')}`;
    };
    // 開了莫德雷／奧伯倫時，名單少一個人是規則不是 bug，要講：梅林看不到莫德雷、壞人彼此看不到奧伯倫
    const options = room.room?.options;
    const except = (r: 'mordred' | 'oberon') => t('knownExcept', { role: t(`role_${r}`) });
    const hintFor = (knownNames: string) => myRole === 'merlin' ? t('known_merlin', { names: knownNames }) + (options?.mordred ? except('mordred') : '')
        : myRole === 'percival' ? t('known_percival', { names: knownNames })
            : EVIL_ROLES.has(myRole) && myRole !== 'oberon'
                ? t('known_evil', { names: knownNames || t('knownNoneInline') }) + (options?.oberon ? except('oberon') : '')
                : t('known_none');

    const mode: SeatMode = phase === 'team_building' && isLeader ? 'team'
        : phase === 'assassinate' && isAssassin ? 'assassin' : null;
    const onSeat = (s: number) => {
        sound.warmup();
        if (mode === 'team') {
            const size = gamePhase?.quest_size ?? 0;
            setPicked(prev => prev.includes(s) ? prev.filter(x => x !== s) : prev.length >= size ? prev : [...prev, s]);
        } else if (mode === 'assassin') {
            setTarget(s);
        }
    };

    const toggleMute = () => {
        const next = !muted;
        setMuted(next);
        sound.setMuted(next);
    };

    // 階段轉場橫幅文字
    const banner = !gamePhase || phase === 'game_over' ? null
        : phase === 'team_building' ? t('banner_team_building', { n: gamePhase.round + 1, name: seatName(gamePhase.leader) })
            : t(`banner_${phase}`);

    return (
        // 桌機（desk：夠寬也夠高）：整塊鎖一個視窗高、左欄自己捲、聊天固定在右。手機（含橫放）不鎖高度改整頁捲 ——
        // 鎖高時扣掉聊天（h-72），左欄剩的高度光桌子就佔滿，投票鈕得在小框裡捲才看得到
        <div className="flex w-full flex-col gap-3 px-2 py-3 sm:px-3 desk:h-[calc(100svh-120px)] desk:flex-row">
            {/* 左：對局 */}
            <div className="flex flex-1 flex-col gap-3 desk:min-h-0 desk:overflow-y-auto">
                <div className="flex items-center justify-between">
                    <p className="text-sm text-neutral-100">
                        {gamePhase && phase !== 'game_over' && <>{t('questN', { n: gamePhase.round + 1 })} · {t('leaderIs', { name: seatName(gamePhase.leader) })}</>}
                    </p>
                    <div className="flex flex-none items-center gap-2">
                    <ConfirmTwiceButton label={t('leave')} armedLabel={t('leaveConfirm')} onConfirm={actions.backToLobby} />
                    <button type="button" onClick={toggleMute} aria-label={muted ? tl('soundOn') : tl('soundOff')}
                        className="flex items-center rounded-lg border border-neutral-600 p-2 text-neutral-300 transition-colors hover:bg-neutral-800">
                        {muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
                    </button>
                    </div>
                </div>

                {!connected && !gameOver && <AvalonReconnecting />}
                {connected && offline.length > 0 && !gameOver && (
                    <p role="status" className="flex items-center justify-center gap-2 rounded-lg border border-amber-700 bg-amber-950 px-3 py-2 text-sm text-amber-300">
                        <WifiOff className="h-4 w-4 flex-none" />{t('offlineWaiting', { names: offline.map(seatName).join('、') })}
                    </p>
                )}

                <div className="relative">
                    <AvalonTable
                        offline={offline}
                        players={role.players} mySeat={mySeat} leader={gamePhase?.leader ?? null}
                        team={phase === 'team_building' ? [] : team} picked={picked} target={target} votes={voteResult}
                        phase={phase} round={gamePhase?.round ?? 0} results={gamePhase?.results ?? []}
                        sizes={role.sizes} failsRequired={role.fails_required} rejects={gamePhase?.rejects ?? 0}
                        mode={mode} marching={phase === 'quest' && !verdict} seatName={seatName} onSeat={onSeat} />
                    {verdict && <AvalonVoteVerdict result={verdict} onDone={() => setVerdictDone(verdict)} />}
                    {/* 階段轉場：key 換了就重播一次淡入淡出 */}
                    {banner && !verdict && (
                        <div key={phaseKey} aria-hidden="true"
                            className="avalon-banner pointer-events-none absolute inset-0 flex items-center justify-center">
                            <span className="rounded-lg border border-amber-500/60 bg-neutral-950/90 px-4 py-2 text-lg font-bold text-white shadow-xl">{banner}</span>
                        </div>
                    )}
                </div>

                {notice && <GameNotice>{t(notice)}</GameNotice>}

                {/* 角色卡與行動區一律並排：手機上疊起來的話，桌子下方先是一整張卡，行動鈕被擠出畫面 */}
                <div className="flex gap-3">
                    <RolePeek role={myRole} knownHint={hintFor(role.known.map(shortName).join('、'))} />
                    <div className="flex flex-1 flex-col gap-3">
                        <ActionPanel room={room} picked={picked} target={target} onPropose={() => actions.proposeTeam(picked)} seatName={seatName} />
                        {((voteResult && !verdict) || questResult) && (
                            <div className="rounded-lg border border-amber-200/20 bg-black/65 p-3 text-sm text-neutral-200">
                                {voteResult && !verdict && <p>{voteResult.approved ? t('teamApproved') : t('teamRejected')}</p>}
                                {questResult && !revealing && (
                                    <p>{t('questOutcome', { round: questResult.round + 1, result: questResult.success ? t('questSuccess') : t('questFail'), fails: questResult.fails })}</p>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* 右：聊天 */}
            <div className="flex h-72 flex-col rounded-lg bg-black/65 desk:h-auto desk:w-72 lg:desk:w-80">
                <AvalonChat chat={chat} connected={connected} onSend={actions.sendChat} />
            </div>

            {introDone !== role && !role.resume && <RoleIntro role={myRole} knownHint={hintFor(role.known.map(seatName).join('、'))} onDone={() => setIntroDone(role)} />}

            {revealing && questResult && (
                <AvalonQuestReveal key={questResult.round} round={questResult.round} team={questResult.team}
                    fails={questResult.fails} success={questResult.success} onDone={() => setRevealDone(questResult)} />
            )}

            {gameOver && strikeTarget && !revealing && (
                <AvalonStrike name={seatName(strikeTarget.seat)} seat={strikeTarget.seat} role={strikeTarget.role} onDone={() => setStrikeDone(gameOver)} />
            )}

            {gameOver && !revealing && !verdict && !strikeTarget && (
                <AvalonGameOver gameOver={gameOver} isGood={isGood} mySeat={mySeat} seatName={seatName} onBack={actions.backToLobby}
                    onAgain={room.room ? actions.playAgain : undefined} />
            )}
        </div>
    );
}

function ActionPanel({ room, picked, target, onPropose, seatName }: {
    room: UseAvalonRoom; picked: number[]; target: number | null; onPropose: () => void; seatName: (s: number) => string;
}) {
    const t = useTranslations('Avalon');
    const { role, gamePhase, proposedTeam, voted, cardPlayed, connected, actions } = room;

    if (!role || !gamePhase) return null;
    const phase = gamePhase.phase;
    const mySeat = role.your_seat;
    const isGood = GOOD_ROLES.has(role.your_role);
    const isLeader = gamePhase.leader === mySeat;
    const team = proposedTeam?.team ?? gamePhase.team ?? [];
    const onTeam = team.includes(mySeat);
    const isAssassin = role.your_role === 'assassin';

    return (
        <div className="rounded-lg border border-amber-200/20 bg-black/65 p-3">
            {/* 否決軌只有桌上幾顆點，第 5 次否決就直接輸，要明講 */}
            {gamePhase.rejects >= 4 && (phase === 'team_building' || phase === 'team_vote') && (
                <p className="mb-2 text-sm font-semibold text-red-400">{t('lastRejectWarning')}</p>
            )}
            {phase === 'team_building' && (isLeader ? (
                <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium">{t('pickOnTable', { n: picked.length, size: gamePhase.quest_size })}</p>
                    <button onClick={onPropose} disabled={!connected || picked.length !== gamePhase.quest_size}
                        className="self-start rounded-lg bg-primary-700 px-4 min-h-11 text-sm font-medium text-white transition-colors hover:bg-primary-800 disabled:opacity-40">
                        {t('proposeTeam')}（{picked.length}/{gamePhase.quest_size}）
                    </button>
                </div>
            ) : <p className="text-sm text-neutral-300">{t('waitLeader', { name: seatName(gamePhase.leader) })}</p>)}

            {phase === 'team_vote' && (
                <div className="flex flex-col gap-2">
                    <p className="text-sm">{t('voteOnTeam')}：{team.map(seatName).join('、')}</p>
                    {voted ? <p className="text-sm text-neutral-300">{t('votedWait')}</p> : (
                        // 小手機放不下兩顆並排：代幣先縮小，還不夠（英文）就換行，字不能被擠成直排
                        <div className="flex flex-wrap gap-2 min-[375px]:gap-3">
                            <button onClick={() => actions.teamVote(true)} disabled={!connected} className="disabled:opacity-40 flex items-center gap-1 whitespace-nowrap rounded-lg bg-green-700 px-2 min-h-11 min-[375px]:gap-1.5 min-[375px]:px-4 text-sm font-medium text-white hover:bg-green-800">
                                <Image src={VOTE_ART.approve} alt="" width={32} height={32} loading="eager" className="size-6 rounded-full min-[375px]:size-8" />{t('approve')}
                            </button>
                            <button onClick={() => actions.teamVote(false)} disabled={!connected} className="disabled:opacity-40 flex items-center gap-1 whitespace-nowrap rounded-lg bg-red-600 px-2 min-h-11 min-[375px]:gap-1.5 min-[375px]:px-4 text-sm font-medium text-white hover:bg-red-700">
                                <Image src={VOTE_ART.reject} alt="" width={32} height={32} loading="eager" className="size-6 rounded-full min-[375px]:size-8" />{t('reject')}
                            </button>
                        </div>
                    )}
                </div>
            )}

            {phase === 'quest' && (
                <div className="flex flex-col gap-2">
                    <p className="text-sm">{t('questTeam')}：{team.map(seatName).join('、')}</p>
                    {!onTeam ? <p className="text-sm text-neutral-300">{t('notOnQuest')}</p>
                        : cardPlayed ? <p className="text-sm text-neutral-300">{t('cardPlayedWait')}</p> : (
                            <div className="flex gap-3">
                                <button onClick={() => actions.questCard(true)} disabled={!connected} className="disabled:opacity-40 rounded-lg bg-green-700 px-4 min-h-11 text-sm font-medium text-white hover:bg-green-800">{t('questSuccess')}</button>
                                {!isGood && <button onClick={() => actions.questCard(false)} disabled={!connected} className="disabled:opacity-40 rounded-lg bg-red-600 px-4 min-h-11 text-sm font-medium text-white hover:bg-red-700">{t('questFail')}</button>}
                            </div>
                        )}
                </div>
            )}

            {phase === 'assassinate' && (isAssassin ? (
                <div className="flex flex-col gap-2">
                    <p className="text-sm font-medium text-red-400">
                        {t('assassinPrompt')} · {target !== null ? seatName(target) : t('assassinPickOnTable')}
                    </p>
                    <button onClick={() => target !== null && actions.assassinate(target)} disabled={!connected || target === null}
                        className="flex items-center gap-1.5 self-start rounded-lg bg-red-600 px-4 min-h-11 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-40">
                        <Swords className="h-4 w-4" />{t('confirmAssassinate')}
                    </button>
                </div>
            ) : <p className="text-sm text-neutral-300">{t('assassinThinking')}</p>)}
        </div>
    );
}
