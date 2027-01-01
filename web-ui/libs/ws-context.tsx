import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';

// 下行訊息外殼。遊戲框架信封含 `game` 欄（chess / gomoku / banqi / western_chess / go / avalon / farm）；
// 非遊戲訊息（user_joined 等）無 game。listener 第二參數拿到整則 msg 供過濾。
export interface WsMessage { type: string; game?: string; data?: unknown }
type Listener = (data: unknown, msg: WsMessage) => void;
// 重連成功後（非首次連上）會呼叫的 init 回呼，讓畫面依當下狀態重送初始訊息
type ReconnectHandler = () => void;

interface WsContextValue {
    subscribe: (type: string, fn: Listener) => void;
    unsubscribe: (type: string, fn: Listener) => void;
    // game：遊戲框架信封需帶（如 'chess'）；一般 WS 訊息省略
    send: (type: string, data?: unknown, game?: string) => void;
    // 註冊「重連後重送初始訊息」的回呼。server 重啟會遺失大廳訂閱、連線記錄與對局（阿瓦隆的對局會保留），
    // 重連成功後本回呼會被呼叫，consumer 應依當下畫面重送 join_lobby 等初始訊息。
    // 只在「重連」時觸發，首次連線不呼叫（首次 init 仍由 consumer mount 時自行送）。
    // 回傳取消註冊函式。
    onReconnect: (fn: ReconnectHandler) => () => void;
    // 丟掉目前的連線立刻重連：手機從背景回來時 socket 可能早就斷了，瀏覽器卻還以為開著
    reconnect: () => void;
}

const WsContext = createContext<WsContextValue | null>(null);
// 連線狀態另開一個 context：連上／斷線時只重畫有在看它的畫面
const WsConnectedContext = createContext(false);

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;
// 連續重連失敗超過此次數（每次都立刻失敗的話約 15～31 秒）才顯示「請重新整理」提示，背景仍持續嘗試
const RECONNECT_FAIL_THRESHOLD = 5;

export function WsProvider({ children, hasSession, wsUrl, lostLabel }: { children: React.ReactNode; hasSession: boolean; wsUrl: string; lostLabel: string }) {
    const listenersRef = useRef<Map<string, Set<Listener>>>(new Map());
    const reconnectHandlersRef = useRef<Set<ReconnectHandler>>(new Set());
    const wsRef = useRef<WebSocket | null>(null);
    // open 前送的訊息暫存，onopen 時 flush（給 mount 即送的 join_lobby 用）
    const pendingRef = useRef<string[]>([]);
    // 連線是否曾經成功過：用來區分「首次連上」與「重連連上」
    const hasConnectedRef = useRef(false);
    const reconnectRef = useRef<() => void>(() => {});
    const [connected, setConnected] = useState(false);
    // 長時間連不上時顯示提示（背景仍重試）
    const [lostConnection, setLostConnection] = useState(false);

    useEffect(() => {
        // WS_URL 未設定時直接不建立連線（例如本地後端沒開）
        if (!wsUrl) return;

        let destroyed = false;
        let attempt = 0;
        let timeoutId: ReturnType<typeof setTimeout>;

        const scheduleReconnect = () => {
            if (destroyed) return;
            // 指數退避 + jitter（避免多 client 同時重連打爆 server）
            const capped = Math.min(RECONNECT_BASE_MS * 2 ** attempt, RECONNECT_MAX_MS);
            const delay = capped * (0.5 + Math.random() * 0.5);
            attempt++;
            if (attempt > RECONNECT_FAIL_THRESHOLD) setLostConnection(true);
            timeoutId = setTimeout(connect, delay);
        };

        let connecting = false;
        const connect = async () => {
            connecting = true;
            // admin 已登入：先換一次性連線票（30 秒效期、票是一次性的，每次連線都要換新），
            // token 本體不進 WS URL；換票失敗就退回匿名連線
            let url = `${wsUrl}/ws`;
            if (hasSession) {
                try {
                    const res = await fetch('/api/auth/ws-ticket', { method: 'POST' });
                    if (res.ok) {
                        // ticket 為 null：已登入但沒有 ws:read（route 把後端 403 轉成這個），匿名連線
                        const { ticket } = await res.json() as { ticket: string | null };
                        if (ticket) url = `${wsUrl}/ws?ticket=${ticket}`;
                    }
                } catch { /* 換票失敗，匿名連線 */ }
            }
            connecting = false;
            if (destroyed) return;

            const ws = new WebSocket(url);
            wsRef.current = ws;

            ws.onmessage = (event: MessageEvent) => {
                try {
                    const msg = JSON.parse(event.data as string) as WsMessage;
                    listenersRef.current.get(msg.type)?.forEach(fn => fn(msg.data, msg));
                } catch {
                    // ignore non-JSON frames
                }
            };

            ws.onopen = () => {
                attempt = 0;
                setConnected(true);
                setLostConnection(false);
                const pending = pendingRef.current;
                pendingRef.current = [];
                pending.forEach(frame => ws.send(frame));
                // 重連（非首次）：對 server 是一條新連線（大廳訂閱已不在，server 重啟的話對局也沒了，只有阿瓦隆會保留），呼叫 consumer 重送初始訊息恢復畫面
                if (hasConnectedRef.current) {
                    reconnectHandlersRef.current.forEach(fn => {
                        try { fn(); } catch { /* ignore handler error */ }
                    });
                }
                hasConnectedRef.current = true;
            };

            // onclose / onerror 幾乎都代表 server 重啟或網路中斷，皆觸發重連。
            // 先清掉 handler 再排程，避免舊 socket 殘留事件造成多條連線。
            const handleDown = () => {
                ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
                if (wsRef.current === ws) wsRef.current = null;
                setConnected(false);
                scheduleReconnect();
            };
            ws.onclose = handleDown;
            ws.onerror = () => {
                // onerror 後瀏覽器通常接著觸發 onclose；主動 close 以統一走 handleDown
                try { ws.close(); } catch { /* already closing */ }
            };
        };

        void connect();

        const reconnectNow = () => {
            if (destroyed || connecting) return;
            clearTimeout(timeoutId);
            const ws = wsRef.current;
            if (ws) {
                ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
                ws.close();
                wsRef.current = null;
            }
            attempt = 0;
            setConnected(false);
            void connect();
        };
        reconnectRef.current = reconnectNow;

        // 回到前景或網路恢復時，不等退避倒數（最長 30 秒）立刻重連
        const wake = () => {
            if (!document.hidden && !wsRef.current) reconnectNow();
        };
        document.addEventListener('visibilitychange', wake);
        window.addEventListener('online', wake);

        return () => {
            destroyed = true;
            clearTimeout(timeoutId);
            document.removeEventListener('visibilitychange', wake);
            window.removeEventListener('online', wake);
            const ws = wsRef.current;
            if (ws) {
                // 清掉 handler 再關，避免 cleanup 觸發的 close 又排程重連
                ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
                ws.close();
            }
            wsRef.current = null;
            hasConnectedRef.current = false;
        };
    }, [hasSession, wsUrl]);

    const value = useMemo<WsContextValue>(() => ({
        subscribe: (type, fn) => {
            const map = listenersRef.current;
            if (!map.has(type)) map.set(type, new Set());
            map.get(type)!.add(fn);
        },
        unsubscribe: (type, fn) => {
            listenersRef.current.get(type)?.delete(fn);
        },
        send: (type, data, game) => {
            const envelope: WsMessage = { type };
            if (game !== undefined) envelope.game = game;
            if (data !== undefined) envelope.data = data;
            const frame = JSON.stringify(envelope);
            const ws = wsRef.current;
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(frame);
            } else {
                // 連線未開：暫存，onopen flush
                pendingRef.current.push(frame);
            }
        },
        onReconnect: (fn) => {
            reconnectHandlersRef.current.add(fn);
            return () => { reconnectHandlersRef.current.delete(fn); };
        },
        reconnect: () => reconnectRef.current(),
    }), []);

    return (
        <WsContext.Provider value={value}>
            <WsConnectedContext.Provider value={connected}>{children}</WsConnectedContext.Provider>
            {lostConnection && <WsLostBanner label={lostLabel} />}
        </WsContext.Provider>
    );
}

// 連線長時間中斷提示（背景仍持續重連，恢復後自動消失）。
// WsProvider 掛在最外層（IntlProvider 之外），拿不到 useTranslations，
// 故文案由伺服器隨頁面帶下來（runtime/boot.ts 的 `lostLabel`），以 prop 傳進來。
function WsLostBanner({ label }: { label: string }) {
    return (
        <div
            role="status"
            className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-red-600 px-4 py-2 text-sm text-white shadow-lg"
        >
            {label}
        </div>
    );
}

/** 目前是否連著 WS；第一次連上之前也是 false */
export function useWsConnected() {
    return useContext(WsConnectedContext);
}

export function useWsContext() {
    const ctx = useContext(WsContext);
    if (!ctx) throw new Error('useWsContext must be used within WsProvider');
    return ctx;
}
