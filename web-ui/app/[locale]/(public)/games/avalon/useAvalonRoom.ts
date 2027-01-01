import { useCallback, useEffect, useRef, useState } from 'react';
import { useWsConnected, useWsContext } from '@/libs/ws-context';
import { useRoomBase } from '../_shared/useRoomBase';
import { sound } from '../_shared/sound';
import { clearToken, isResumeRejected, loadSavedInvite, loadSavedToken, loadTabToken, saveInvite, saveToken } from './seat-token';
import {
    GAME,
    type RoomSummary, type RoomListData, type RoomUpdateData, type RoomClosedData,
    type RoleAssignedData, type PhaseChangedData, type TeamProposedData, type VoteResultData,
    type QuestResultData, type QuestResultView, type GameOverData, type GameOverView, type ChatData, type ChatEntry,
    type RoomOptions, type PresenceData, type SeatTokenData,
} from './avalon-types';

export type UiPhase = 'connecting' | 'lobby' | 'room' | 'playing';

const KNOWN_ERR = new Set([
    'already_committed', 'bad_room_id', 'room_not_found', 'room_full', 'already_started',
    'not_in_room', 'not_host', 'cannot_start', 'not_in_game', 'not_leader', 'bad_team',
    'bad_team_size', 'wrong_phase', 'bad_vote', 'bad_card', 'not_on_team', 'good_must_succeed',
    'bad_target', 'not_assassin', 'too_many_special_evil', 'bad_player_count',
    // 房間數上限（common/room.rs MAX_ROOMS）、連線收訊超量、games 功能被關閉
    'too_many_rooms', 'rate_limited', 'feature_disabled',
    'resume_failed',
]);

// 離開畫面這麼久才在回來時重新對一次狀態：快速切換分頁不必
const RESYNC_AFTER_MS = 5000;
// 重新對狀態多久沒回就當作連線已死
const RESYNC_TIMEOUT_MS = 4000;

export interface UseAvalonRoom {
    uiPhase: UiPhase;
    rooms: RoomSummary[];
    room: RoomUpdateData | null;
    role: RoleAssignedData | null;  // ⚠️ 只屬於自己，永不外送
    gamePhase: PhaseChangedData | null;
    proposedTeam: { team: number[]; leader: number } | null;
    voteResult: VoteResultData | null;
    questResult: QuestResultView | null;
    gameOver: GameOverView | null;
    chat: ChatEntry[];
    notice: string | null;          // i18n key（Avalon namespace）
    voted: boolean;
    cardPlayed: boolean;
    offline: number[];              // 斷線中的座位
    connected: boolean;             // 自己是否連著（且已接回座位）
    canReturn: boolean;             // 大廳：這台裝置有一個還沒結束的座位可以接回
    invite: string | null;          // 從邀請連結進來、還沒加入的那間房
    iAmHost: boolean;               // 看 room_update 的 your_seat：重新整理接回後才還認得
    actions: {
        createRoom: (roomName: string, nickname: string, options: RoomOptions) => void;
        joinRoom: (roomId: number, nickname: string) => void;
        joinInvite: (nickname: string) => void;
        leaveRoom: () => void;
        startGame: () => void;
        sendChat: (text: string) => void;
        proposeTeam: (team: number[]) => void;
        teamVote: (approve: boolean) => void;
        questCard: (success: boolean) => void;
        assassinate: (target: number) => void;
        backToLobby: () => void;
        playAgain: () => void;
        returnToRoom: () => void;
    };
}

export function useAvalonRoom(): UseAvalonRoom {
    const { send, reconnect } = useWsContext();
    const wsConnected = useWsConnected();

    const [uiPhase, setUiPhase] = useState<UiPhase>('connecting');
    const [rooms, setRooms] = useState<RoomSummary[]>([]);
    const [room, setRoom] = useState<RoomUpdateData | null>(null);
    const [role, setRole] = useState<RoleAssignedData | null>(null);
    const [gamePhase, setGamePhase] = useState<PhaseChangedData | null>(null);
    const [proposedTeam, setProposedTeam] = useState<{ team: number[]; leader: number } | null>(null);
    const [voteResult, setVoteResult] = useState<VoteResultData | null>(null);
    const [questResult, setQuestResult] = useState<QuestResultView | null>(null);
    const [gameOver, setGameOver] = useState<GameOverView | null>(null);
    const [chat, setChat] = useState<ChatEntry[]>([]);
    const [voted, setVoted] = useState(false);
    const [cardPlayed, setCardPlayed] = useState(false);

    const [offline, setOffline] = useState<number[]>([]);
    const [resuming, setResuming] = useState(false);
    const [canReturn, setCanReturn] = useState(false);
    const [invite, setInvite] = useState<string | null>(null);

    // 自己的座位憑證；有值 = 正在房內或對局中
    const tokenRef = useRef<string | null>(null);
    // 等 resume_room 回覆中（handler 要同步讀，另存 ref）
    const resumingRef = useRef(false);
    const resyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const chatSeq = useRef(0);
    // 自己的座位：只給 handler 判斷「這則聊天是不是自己發的」（自己的不響）
    const mySeatRef = useRef<number | null>(null);
    const lastPhaseRef = useRef<string | null>(null);
    // 正在出征的隊伍，只給 quest_result 用（同一輪 render 內連續收到時 state 還是舊的）
    const questTeamRef = useRef<number[]>([]);

    // 房內狀態全清（room_closed / 重連 / 回大廳共用）
    const resetRoom = useCallback(() => {
        setRoom(null); setRole(null); setGamePhase(null); setGameOver(null);
        setChat([]); // 不清的話，換到下一間房還看得到上一房的聊天
        setOffline([]);
        mySeatRef.current = null; lastPhaseRef.current = null;
    }, []);

    const dropToken = useCallback((keepSaved = false) => {
        clearToken(tokenRef.current, { keepSaved });
        tokenRef.current = null;
        setCanReturn(!!loadSavedToken());
    }, []);

    const resume = useCallback((token: string) => {
        tokenRef.current = token;
        resumingRef.current = true;
        setResuming(true);
        send('resume_room', { token }, GAME);
    }, [send]);

    /// 後端回了（接回成功或失敗）
    const resumeSettled = () => {
        resumingRef.current = false;
        setResuming(false);
        if (resyncTimer.current) clearTimeout(resyncTimer.current);
        resyncTimer.current = null;
    };

    const { notice, setNotice } = useRoomBase({
        game: GAME,
        knownErrors: KNOWN_ERR,
        handlers: {
            room_list: d => {
                setRooms((d as RoomListData).rooms);
                // 正在接回座位：先停在「連線中」，不要閃一下大廳
                if (!resumingRef.current) setUiPhase(p => (p === 'connecting' ? 'lobby' : p));
            },
            lobby_update: d => setRooms((d as RoomListData).rooms),
            room_created: () => { /* room_update 隨後到，狀態由它建立 */ },
            seat_token: d => {
                tokenRef.current = (d as SeatTokenData).token;
                saveToken(tokenRef.current);
            },
            presence: d => setOffline((d as PresenceData).offline),
            room_update: d => {
                const update = d as RoomUpdateData;
                if (resumingRef.current) {
                    resumeSettled();
                    setNotice(null);
                    if (tokenRef.current) saveToken(tokenRef.current); // 從大廳按「回到房間」接回的，這個分頁也要記住
                }
                setRoom(update);
                saveInvite(tokenRef.current, update.invite);
                setInvite(null);
                mySeatRef.current = update.your_seat; // 回到等待房後有人離開，座位會遞補
                setUiPhase(p => (p === 'playing' ? p : 'room'));
            },
            room_closed: d => {
                const { reason } = d as RoomClosedData;
                // 結局還在看，房主就走了：結果留著，只是不能再來一局（room 為 null）
                if (gameOver && reason !== 'taken_over') { dropToken(); setRoom(null); return; }
                setNotice(`closed_${reason}`);
                // 被自己的另一個分頁接手：憑證還有效，只是不歸這個分頁
                dropToken(reason === 'taken_over');
                resetRoom();
                send('join_lobby', undefined, GAME);
                setUiPhase('connecting');
            },
            role_assigned: d => {
                const r = d as RoleAssignedData;
                setRole(r);
                mySeatRef.current = r.your_seat;
                setProposedTeam(null); setVoteResult(r.resume?.last_vote ?? null); setQuestResult(null);
                if (!r.resume) setGameOver(null); // 接回時由下一則 phase_changed 決定：重設會讓結局音效與動畫重播
                setVoted(false); setCardPlayed(false);
                setUiPhase('playing');
            },
            phase_changed: d => {
                const p = d as PhaseChangedData;
                // 音效不放進 setState updater（StrictMode 會呼叫兩次）；上一個階段另存 ref
                if (p.phase === 'assassinate' && lastPhaseRef.current !== 'assassinate' && p.acted === undefined) sound.assassinPhase();
                lastPhaseRef.current = p.phase;
                setGamePhase(p);
                // 任務中重連的人沒收到 team_proposed；任務結束後 team 就清空了，揭曉時還要知道是誰出征
                if (p.phase === 'quest') {
                    setProposedTeam({ team: p.team, leader: p.leader });
                    questTeamRef.current = p.team;
                }
                if (p.phase !== 'game_over') setGameOver(null);
                setVoted(!!p.acted && p.phase === 'team_vote'); setCardPlayed(!!p.acted && p.phase === 'quest');
            },
            team_proposed: d => {
                setProposedTeam(d as TeamProposedData);
                // 上一輪的任務結果留著：揭曉可能還在播，而且失敗票數別的地方查不到
                setVoteResult(null);
            },
            vote_result: d => { sound.voteReveal(); setVoteResult(d as VoteResultData); },
            quest_result: d => setQuestResult({ ...(d as QuestResultData), team: questTeamRef.current }),
            // 重連補送時，前面會先來一則 phase_changed{game_over}；當場結束的不會
            game_over: d => setGameOver({ ...(d as GameOverData), live: lastPhaseRef.current !== 'game_over' }),
            chat: d => {
                const c = d as ChatData;
                if (c.seat !== mySeatRef.current) sound.chat();
                setChat(prev => [...prev, { ...c, id: ++chatSeq.current }].slice(-200));
            },
        },
        onReconnectReset: () => {
            // 有座位就接回去，畫面留著；接不回來（保留逾時、server 當機過）走 onError
            if (tokenRef.current) { resume(tokenRef.current); return; }
            if (gameOver) return; // 結局還在看，按「返回大廳」時再重整
            resetRoom(); setUiPhase('connecting');
        },
        onEnter: () => {
            const code = new URLSearchParams(window.location.search).get('room');
            if (code) {
                setInvite(code);
                // 用過就從網址拿掉：之後重新整理不該又被邀請一次
                window.history.replaceState(window.history.state, '', window.location.pathname);
            }
            const token = loadTabToken() ?? (code && code === loadSavedInvite() ? loadSavedToken() : null);
            if (token) resume(token);
            else setCanReturn(!!loadSavedToken());
        },
        onError: reason => {
            if (reason === 'room_not_found') setInvite(null);
            if (!resumingRef.current || !isResumeRejected(reason)) return;
            resumeSettled();
            if (invite) setNotice(null); // 舊座位接不回沒關係，畫面上有邀請可以按
            dropToken();
            resetRoom();
            setUiPhase('lobby');
        },
        // 切離頁面不等於離開：座位先保留（手機誤觸返回、點到別的連結），回到這頁會自動接回
        leaveOnUnmount: () => {
            if (resyncTimer.current) clearTimeout(resyncTimer.current);
            // 還沒拿到憑證就離開（剛按下建房或加入、回覆還沒到）：接不回來，直接退出。沒在房內時 server 會略過
            send(tokenRef.current ? 'detach_room' : 'leave_room', undefined, GAME);
        },
    });

    // 手機鎖屏或切去別的 App 回來：重新對一次狀態。沒回應代表連線其實已經斷了，直接重連
    useEffect(() => {
        let hiddenAt = 0;
        const onVisible = () => {
            if (document.hidden) { hiddenAt = Date.now(); return; }
            if (!wsConnected || !tokenRef.current || Date.now() - hiddenAt < RESYNC_AFTER_MS) return;
            resume(tokenRef.current);
            if (resyncTimer.current) clearTimeout(resyncTimer.current);
            resyncTimer.current = setTimeout(reconnect, RESYNC_TIMEOUT_MS);
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [wsConnected, resume, reconnect]);

    const actions = {
        createRoom: useCallback((roomName: string, nickname: string, options: RoomOptions) => {
            setNotice(null);
            const data: Record<string, unknown> = {};
            if (roomName) data.room_name = roomName;
            if (nickname) data.nickname = nickname;
            if (options.mordred || options.oberon) data.options = options;
            send('create_room', data, GAME);
        }, [send, setNotice]),
        joinRoom: useCallback((roomId: number, nickname: string) => {
            setNotice(null);
            send('join_room', nickname ? { room_id: roomId, nickname } : { room_id: roomId }, GAME);
        }, [send, setNotice]),
        joinInvite: useCallback((nickname: string) => {
            setNotice(null);
            send('join_room', nickname ? { invite, nickname } : { invite }, GAME);
        }, [send, setNotice, invite]),
        leaveRoom: useCallback(() => { send('leave_room', undefined, GAME); }, [send]),
        startGame: useCallback(() => send('start_game', undefined, GAME), [send]),
        sendChat: useCallback((text: string) => send('chat', { text }, GAME), [send]),
        proposeTeam: useCallback((team: number[]) => send('propose_team', { team }, GAME), [send]),
        teamVote: useCallback((approve: boolean) => { setVoted(true); send('team_vote', { approve }, GAME); }, [send]),
        questCard: useCallback((success: boolean) => { setCardPlayed(true); send('quest_card', { success }, GAME); }, [send]),
        assassinate: useCallback((target: number) => send('assassinate', { target }, GAME), [send]),
        backToLobby: useCallback(() => {
            setNotice(null);
            dropToken();
            resetRoom();
            send('leave_room', undefined, GAME);
            send('join_lobby', undefined, GAME);
            setUiPhase('connecting');
        }, [send, setNotice, resetRoom, dropToken]),
        // 看完結局回到同一間等待房（聊天留著，大家接著講）
        playAgain: useCallback(() => {
            send('play_again', undefined, GAME);
            // 自己先標成回來了，不然要等一趟網路，自己那格會閃一下「看結果中」
            setRoom(r => r && { ...r, players: r.players.map(p => p.seat === r.your_seat ? { ...p, viewing_result: false } : p) });
            setRole(null); setGamePhase(null); setGameOver(null);
            lastPhaseRef.current = null;
            setUiPhase('room');
        }, [send]),
        returnToRoom: useCallback(() => {
            const token = loadSavedToken();
            setNotice(null);
            if (token) resume(token);
            else setCanReturn(false);
        }, [resume, setNotice]),
    };

    return {
        uiPhase, rooms, room, role, gamePhase, proposedTeam, voteResult, questResult,
        gameOver, chat, notice, voted, cardPlayed, actions,
        iAmHost: !!room && room.your_seat === room.host_seat,
        offline, canReturn, invite, connected: wsConnected && !resuming,
    };
}
