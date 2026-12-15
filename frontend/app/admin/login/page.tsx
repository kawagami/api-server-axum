"use client";

import { startTransition, useActionState, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { KeyRound } from 'lucide-react';
import {
    browserSupportsWebAuthn,
    browserSupportsWebAuthnAutofill,
    startAuthentication,
    startRegistration,
} from '@simplewebauthn/browser';
import { startTokenRefresh } from '@/libs/token-refresh';
import { safeRedirectPath } from '@/libs/safe-redirect';
import PendingButton from '@/components/pending-button';
import { beginPasskeyRegistration, finishPasskeyRegistration, getPasskeys } from '@/api/auth.actions';
import { callAction } from '@/libs/api-error';

type LoginState = { error: string | null };

// 使用者是按哪一顆完成登入的：換頁期間由那一顆繼續轉圈
type LoginVia = 'password' | 'passkey' | 'upgrade' | 'skip';

// 升級提示「略過」記憶：30 天內不再煩
const DISMISS_KEY = 'passkey_prompt_dismissed_at';
const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

function upgradePromptDismissed(): boolean {
    try {
        const at = Number(localStorage.getItem(DISMISS_KEY));
        return Number.isFinite(at) && at > 0 && Date.now() - at < DISMISS_MS;
    } catch {
        return true;
    }
}

// stage：begin = 還沒碰到驗證器（例如被限流）；finish = 使用者已選好 passkey、後端驗證不過。
// finish 的狀態碼：410 = 挑戰過期（5 分鐘）或已用過，重拿一輪即可；401 = 真的驗不過
type PasskeyLoginError = Error & { status?: number; stage?: 'begin' | 'finish' };

// onPicked：使用者選好 passkey、開始送後端驗證
async function passkeyLoginOnce(useAutofill: boolean, onPicked?: () => void): Promise<void> {
    const beginRes = await fetch('/api/auth/passkey/login/begin', { method: 'POST' });
    if (!beginRes.ok) {
        const err: PasskeyLoginError = new Error(`begin ${beginRes.status}`);
        err.status = beginRes.status;
        err.stage = 'begin';
        throw err;
    }
    const { auth_id, options } = await beginRes.json();

    const credential = await startAuthentication({
        optionsJSON: options.publicKey,
        useBrowserAutofill: useAutofill,
    });
    onPicked?.();

    const finishRes = await fetch('/api/auth/passkey/login/finish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ auth_id, credential }),
    });
    if (!finishRes.ok) {
        const err: PasskeyLoginError = new Error(`finish ${finishRes.status}`);
        err.status = finishRes.status;
        err.stage = 'finish';
        throw err;
    }
}

async function shouldOfferPasskey(): Promise<boolean> {
    try {
        if (!browserSupportsWebAuthn() || upgradePromptDismissed()) return false;
        return (await getPasskeys()).length === 0;
    } catch {
        return false; // 提示失敗不擋登入
    }
}

// 401 最常見的真實情境是「這把 passkey 已在後台刪掉、裝置上還留著」，叫人「再試一次」只會一直失敗
function passkeyErrorMessage(status: number | undefined): string {
    if (status === 401) return 'Passkey 驗證失敗。若這把 Passkey 已在後台刪除，請改用密碼登入';
    if (status === 410) return 'Passkey 驗證逾時，請再試一次';
    if (status === 429) return '嘗試次數過多，請稍後再試';
    return '登入失敗，請稍後再試或改用密碼';
}

export default function Login() {
    const router = useRouter();
    const searchParams = useSearchParams();
    // open-redirect 防護：只收站內路徑（規則見 libs/safe-redirect.ts，proxy 與 OAuth callback 共用）
    const redirectUrl = safeRedirectPath(searchParams.get('redirect'), '/admin');

    const [passkeyError, setPasskeyError] = useState<string | null>(null);
    const [passkeyPending, setPasskeyPending] = useState(false);
    const [showUpgrade, setShowUpgrade] = useState(false);
    const [upgradePending, setUpgradePending] = useState(false);
    const [upgradeError, setUpgradeError] = useState<string | null>(null);
    // 改用 passkey 登入時把密碼登入的舊錯誤收掉；下次送出密碼才再顯示
    const [passwordErrorVisible, setPasswordErrorVisible] = useState(true);
    const labelRef = useRef<HTMLInputElement>(null);
    const passwordRef = useRef<HTMLInputElement>(null);
    const upgradeHeadingRef = useRef<HTMLHeadingElement>(null);

    // 換頁要等後台 layout 在 server 端抓完資料，慢網路下有好幾秒。用 transition 包住 push，
    // 按鈕才會一直轉圈到新頁面出現；否則登入 API 一回來就恢復成「登入」，看起來像沒按到
    const [navigating, startNavigation] = useTransition();
    const [loginVia, setLoginVia] = useState<LoginVia | null>(null);
    const leavingBy = (via: LoginVia) => navigating && loginVia === via;

    const completeLogin = useCallback((via: LoginVia) => {
        startTokenRefresh();
        setLoginVia(via);
        startNavigation(() => router.push(redirectUrl));
    }, [router, redirectUrl]);

    // Conditional UI：掛載即備妥挑戰，使用者點帳號欄 autofill 選 passkey 即完成登入。
    // 挑戰過期（finish 410）→ 重新掛一輪讓下次選取有效。
    // 401 是真的驗不過（多半是 passkey 已在後台刪除）：要顯示出來，不能當過期靜默重試，
    // 否則使用者選了 passkey 卻什麼事都沒發生
    useEffect(() => {
        let active = true;
        (async () => {
            if (!(await browserSupportsWebAuthnAutofill())) return;
            for (let attempt = 0; active && attempt < 2; attempt++) {
                try {
                    await passkeyLoginOnce(true, () => { if (active) setPasskeyPending(true); });
                    if (active) {
                        completeLogin('passkey');
                        setPasskeyPending(false);
                    }
                    return;
                } catch (e) {
                    const err = e as PasskeyLoginError;
                    // StrictMode double-effect / 之後啟動的 modal ceremony 都會 cancel 這輪，屬預期
                    if (err.name === 'AbortError' || err.name === 'NotAllowedError') return;
                    if (active && err.stage !== 'begin') setPasskeyPending(false);
                    if (err.status === 410) continue;
                    // begin 失敗（例如限流）時使用者還沒做任何事，不跳錯誤；按鈕登入仍可用
                    if (active && err.stage === 'finish') {
                        setPasswordErrorVisible(false);
                        setPasskeyError(passkeyErrorMessage(err.status));
                    }
                    return;
                }
            }
        })();
        return () => { active = false; };
    }, [completeLogin]);

    const handlePasskeyButton = async () => {
        if (pending || navigating) return; // 密碼登入已在進行
        setPasskeyError(null);
        setPasswordErrorVisible(false); // 兩種登入的錯誤只留最新一則，不然畫面上同時掛兩行紅字
        setPasskeyPending(true);
        try {
            await passkeyLoginOnce(false);
            completeLogin('passkey');
        } catch (e) {
            const err = e as PasskeyLoginError;
            if (err.name !== 'AbortError' && err.name !== 'NotAllowedError') {
                setPasskeyError(passkeyErrorMessage(err.status));
            }
        } finally {
            setPasskeyPending(false);
        }
    };

    const [state, formAction, pending] = useActionState<LoginState, FormData>(
        async (_prev, formData) => {
            const name = formData.get('name');
            const password = formData.get('password');

            try {
                const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name, password }),
                });

                if (!res.ok) {
                    const data = await res.json();
                    return { error: data.error || '登入失敗' };
                }
            } catch {
                return { error: '網路錯誤，請稍後再試' };
            }

            // 沒有 passkey 且未略過提示時，先問要不要升級，否則直接進後台。
            // 留在 action 裡做：查詢期間 pending 還是 true，按鈕不會提早恢復
            if (await shouldOfferPasskey()) setShowUpgrade(true);
            else completeLogin('password');
            return { error: null };
        },
        { error: null }
    );

    const error = passwordErrorVisible ? state.error : null;

    // 密碼錯誤：清掉密碼、焦點回密碼欄重打；名稱保留（見 onSubmit 的說明）
    useEffect(() => {
        if (!state.error || !passwordRef.current) return;
        passwordRef.current.value = '';
        passwordRef.current.focus();
    }, [state]);

    // 切到「建立 Passkey」畫面時整塊內容換掉，焦點會掉到 body：移到新標題
    useEffect(() => {
        if (showUpgrade) upgradeHeadingRef.current?.focus();
    }, [showUpgrade]);

    const handleUpgradeCreate = async () => {
        if (navigating) return;
        setUpgradeError(null);
        setUpgradePending(true);
        try {
            const begin = await callAction(beginPasskeyRegistration);
            if (!begin.ok) {
                setUpgradeError('建立失敗，可稍後至「Passkey 管理」再試');
                return;
            }
            const credential = await startRegistration({ optionsJSON: begin.data.publicKey });
            const label = labelRef.current?.value.trim() || '我的裝置';
            const result = await finishPasskeyRegistration(credential, label);
            if (!result.ok) {
                setUpgradeError(
                    result.status === 409
                        ? '此裝置已註冊過 passkey'
                        : '建立失敗，可稍後至「Passkey 管理」再試',
                );
                return;
            }
            completeLogin('upgrade');
        } catch (e) {
            const err = e as Error;
            if (err.name === 'NotAllowedError' || err.name === 'AbortError') {
                setUpgradeError(null); // 使用者取消，不當錯誤
            } else {
                setUpgradeError('建立失敗，可稍後至「Passkey 管理」再試');
            }
        } finally {
            setUpgradePending(false);
        }
    };

    const handleUpgradeSkip = () => {
        try {
            localStorage.setItem(DISMISS_KEY, String(Date.now()));
        } catch { /* ignore */ }
        completeLogin('skip');
    };

    return (
        // 後台登入頁沒有 header / footer，不能沿用前台扣 120px 的公式（會多出一段空白）
        <main className="w-full min-h-screen overflow-auto flex justify-center items-center p-4">
            <div className="w-full max-w-md p-8 space-y-6 bg-white dark:bg-neutral-900 rounded-lg shadow-md">
                {showUpgrade ? (
                    <div className="space-y-4">
                        <h1 ref={upgradeHeadingRef} tabIndex={-1} className="text-2xl font-bold text-center text-neutral-800 dark:text-neutral-100">建立 Passkey</h1>
                        <p className="text-sm text-neutral-600 dark:text-neutral-400">
                            使用指紋、臉部辨識或裝置密碼登入，下次免輸入密碼。
                        </p>
                        <div>
                            <label htmlFor="passkey-label" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300">名稱</label>
                            <input
                                type="text"
                                id="passkey-label"
                                ref={labelRef}
                                defaultValue="我的裝置"
                                maxLength={64}
                                className="w-full px-4 py-2 mt-1 text-neutral-900 dark:text-neutral-100 bg-white dark:bg-neutral-700 border border-neutral-300 dark:border-neutral-600 rounded-md shadow-xs"
                            />
                        </div>
                        {upgradeError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{upgradeError}</p>}
                        {/* passkey 的等待多半是使用者在操作驗證器，不是網路慢，所以慢網路文案沿用進行中文字 */}
                        <PendingButton
                            onClick={handleUpgradeCreate}
                            pending={upgradePending || leavingBy('upgrade')}
                            pendingLabel={leavingBy('upgrade') ? '進入後台中…' : '建立中…'}
                            slowLabel={leavingBy('upgrade') ? undefined : '建立中…'}
                            className="w-full flex items-center justify-center gap-2 px-4 py-2 text-white bg-primary-700 rounded-md hover:bg-primary-800 transition-colors"
                        >
                            <KeyRound className="w-4 h-4" />建立 Passkey
                        </PendingButton>
                        <PendingButton
                            onClick={handleUpgradeSkip}
                            pending={leavingBy('skip')}
                            pendingLabel="進入後台中…"
                            disabled={upgradePending || leavingBy('upgrade')}
                            className="w-full flex items-center justify-center gap-2 px-4 py-2 text-neutral-600 dark:text-neutral-300 hover:text-neutral-800 dark:hover:text-neutral-100 text-sm"
                        >
                            略過（30 天內不再詢問）
                        </PendingButton>
                    </div>
                ) : (
                    <>
                        <h1 className="text-2xl font-bold text-center text-neutral-800 dark:text-neutral-100">後台登入</h1>
                        {/* 不用 <form action>：React 19 送出後一律重設表單，打錯密碼連名稱也一起被清掉。
                            改 onSubmit 自己派發，失敗時只清密碼（見上方 effect）。
                            method="post"：JS 載完前就按登入會走瀏覽器原生送出，預設的 GET 會把密碼放進網址與 nginx log */}
                        <form
                            method="post"
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (pending || navigating) return;
                                setPasswordErrorVisible(true);
                                setPasskeyError(null);
                                const fd = new FormData(e.currentTarget);
                                startTransition(() => formAction(fd));
                            }}
                            className="space-y-4"
                        >
                            <div>
                                <label htmlFor="name" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300">名稱</label>
                                <input type="text" id="name" name="name" autoComplete="username webauthn" className="w-full px-4 py-2 mt-1 text-neutral-900 dark:text-neutral-100 bg-white dark:bg-neutral-700 border border-neutral-300 dark:border-neutral-600 rounded-md shadow-xs" placeholder="輸入管理員名稱" required />
                            </div>
                            <div>
                                <label htmlFor="password" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300">密碼</label>
                                <input ref={passwordRef} type="password" id="password" name="password" autoComplete="current-password" className="w-full px-4 py-2 mt-1 text-neutral-900 dark:text-neutral-100 bg-white dark:bg-neutral-700 border border-neutral-300 dark:border-neutral-600 rounded-md shadow-xs" placeholder="輸入密碼" required />
                            </div>
                            {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
                            <PendingButton
                                type="submit"
                                pending={pending || leavingBy('password')}
                                pendingLabel="登入中…"
                                className="w-full flex items-center justify-center gap-2 px-4 py-2 text-white bg-primary-700 rounded-md hover:bg-primary-800 transition-colors"
                            >
                                登入
                            </PendingButton>
                        </form>
                        <div className="flex items-center gap-3">
                            <div className="flex-1 border-t border-neutral-200 dark:border-neutral-600" />
                            <span className="text-xs text-neutral-500 dark:text-neutral-400">或</span>
                            <div className="flex-1 border-t border-neutral-200 dark:border-neutral-600" />
                        </div>
                        {passkeyError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{passkeyError}</p>}
                        <PendingButton
                            onClick={handlePasskeyButton}
                            pending={passkeyPending || leavingBy('passkey')}
                            pendingLabel={leavingBy('passkey') ? '登入中…' : '驗證中…'}
                            slowLabel={leavingBy('passkey') ? undefined : '驗證中…'}
                            className="w-full flex items-center justify-center gap-2 px-4 py-2 border border-primary-600 text-primary-700 dark:text-primary-400 dark:border-primary-400 rounded-md hover:bg-primary-50 dark:hover:bg-neutral-700 transition-colors"
                        >
                            <KeyRound className="w-4 h-4" />使用 Passkey 登入
                        </PendingButton>
                    </>
                )}
            </div>
        </main>
    );
}
