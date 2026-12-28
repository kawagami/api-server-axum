import { answerVocabRun, assistVocabRun, finishVocabRun, getVocabLeaderboard, getVocabMe, getVocabMistakes, startVocabRun } from "@/api/vocab.actions";
import { PublicPendingButton } from "@/components/pending-button";
import { callAction } from "@/libs/api-error";
import type { VocabAssistKind, VocabDaily, VocabLanguage, VocabLeaderboard, VocabLeaderboardPeriod, VocabMe, VocabMistakesPage, VocabQuestion, VocabRunMode, VocabRunResult } from "@/types";
import { Link } from "@/i18n/navigation";
import { BookOpenCheck, Clock, Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "use-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { vocabSound } from "./sound";
import { canSpeak, speak } from "./speak";
import { addGuestRun, loadDailyRecord, loadGuestStats, loadPrefs, saveDailyRecord, savePrefs, type DailyRecord, type GuestStats } from "./prefs";
import { DailyCard, DailyResultCard, ItemBar, MissedWordsCard, RevengeBadge, SpeedBar } from "./extras";
import { DURATIONS, FEEDBACK_MS_CORRECT, FEEDBACK_MS_WRONG, MISTAKE_PAGE_SIZE, SEARCH_DEBOUNCE_MS } from "./config";
import { LeaderboardCard } from "./leaderboard-card";
import { MistakeBook } from "./mistake-book";
import { DEFAULT_MISTAKE_QUERY, type Feedback, type MissedWord, type MistakeQuery, type Pending, type Phase, addMissed, dailyShareText, hasExtras, hasTimer, isComboMilestone, markRedeemed } from "./model";
import { ChoiceCard, PlayHeader, ReviewHeader, SpellingCard } from "./play-cards";
import { ReviewResultCard, ScoredResultCard } from "./result-cards";
import { AutoSpeakButton, ErrorNote, GuestBanner, GuestStatsCard, LevelCard, ModeButton, MuteButton, QuitButton, VocabHeading, fmtTime } from "./ui";

export default function VocabClient({ initialMe, initialMistakes, initialLeaderboard, initialDaily, isMember, language = "en" }: {
    initialMe: VocabMe | null; initialMistakes: VocabMistakesPage | null;
    initialLeaderboard: VocabLeaderboard | null; initialDaily: VocabDaily | null;
    isMember: boolean; language?: VocabLanguage;
}) {
    const t = useTranslations("Vocab");
    const locale = useLocale();
    const ja = language === "ja";
    const pagePath = ja ? "/vocab-ja" : "/vocab";
    const loginHref = `/login?redirect=${encodeURIComponent(`/${locale}${pagePath}`)}`;
    const [me, setMe] = useState<VocabMe | null>(initialMe);
    const [board, setBoard] = useState<VocabLeaderboard | null>(initialLeaderboard);
    const [boardPeriod, setBoardPeriod] = useState<VocabLeaderboardPeriod>("weekly");
    const [boardLoading, setBoardLoading] = useState(false);
    const [boardError, setBoardError] = useState(false);
    const [phase, setPhase] = useState<Phase>("idle");
    const [mode, setMode] = useState<VocabRunMode>("survival");
    const [durationMin, setDurationMin] = useState<number>(10);
    const [lastMode, setLastMode] = useState<VocabRunMode | null>(null);
    const [busy, setBusy] = useState(false);
    // busy 只負責停用；下面幾個記「按的是哪一顆」，等伺服器時由那一顆顯示進行中
    const [starting, setStarting] = useState<VocabRunMode | null>(null);
    const [sending, setSending] = useState<{ choice: number | null } | null>(null);
    const [usingItem, setUsingItem] = useState<VocabAssistKind | null>(null);
    const [ending, setEnding] = useState(false);
    const [finishFailed, setFinishFailed] = useState(false);
    const [quitArmed, setQuitArmed] = useState(false);
    // 結算卡標題用：只有倒數歸零才是「時間到」（不能看模式判斷：限時生存命用完不是時間到）
    const [endedByTime, setEndedByTime] = useState(false);
    const [error, setError] = useState(false);
    const [canTts, setCanTts] = useState(false);
    const [guest, setGuest] = useState<GuestStats | null>(null);

    // 錯題本(後端強制分頁,搜尋/排序/篩選都在伺服器端做)
    const [mistakes, setMistakes] = useState<VocabMistakesPage | null>(initialMistakes);
    const [mistakeQuery, setMistakeQuery] = useState<MistakeQuery>(DEFAULT_MISTAKE_QUERY);
    const [searchInput, setSearchInput] = useState("");
    const [mistakeLoading, setMistakeLoading] = useState(false);
    const [mistakeError, setMistakeError] = useState(false);

    // 每日挑戰:今日榜(伺服器)+ 本機成績(逐題對錯格只存在這裡)
    const [daily, setDaily] = useState<VocabDaily | null>(initialDaily);
    const [dailyRecord, setDailyRecord] = useState<DailyRecord | null>(null);
    // 道具 / 本局錯字
    const [items, setItems] = useState(0);
    const [removed, setRemoved] = useState<number[]>([]);
    const [missed, setMissed] = useState<MissedWord[]>([]);
    // 換題序號:跳過道具換上的題目題號不變,動畫與計時條要靠它重播
    const [qSeq, setQSeq] = useState(0);
    const gridRef = useRef("");
    const runStartRef = useRef(0);

    const [lives, setLives] = useState(3);
    // 本題連對回了一條命(回饋期間顯示 +1 命、愛心播填滿動畫,換題清掉)
    const [lifeGained, setLifeGained] = useState(false);
    const [combo, setCombo] = useState(0);
    const [runExp, setRunExp] = useState(0);
    const [total, setTotal] = useState(0);
    const [remaining, setRemaining] = useState(0);
    const [timeTotal, setTimeTotal] = useState(0); // 限時模式開局時的總秒數(倒數條用)
    const [question, setQuestion] = useState<VocabQuestion | null>(null);
    const [feedback, setFeedback] = useState<Feedback | null>(null);
    const [result, setResult] = useState<VocabRunResult | null>(null);
    const [spellInput, setSpellInput] = useState("");
    const [muted, setMutedState] = useState(false);
    const [autoSpeak, setAutoSpeak] = useState(true);

    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const runIdRef = useRef("");
    const deadlineRef = useRef<number | null>(null);
    const endedRef = useRef(false);
    const pendingRef = useRef<Pending | null>(null);
    const mistakeSeqRef = useRef(0);
    // 日文拼字:羅馬字即打即轉假名(wanakana 只在日文版載入);IME 組字中不轉、不送出
    const toKanaRef = useRef<((s: string, opt?: object) => string) | null>(null);
    const composingRef = useRef(false);
    useEffect(() => {
        if (ja) import("wanakana").then(m => { toKanaRef.current = m.toKana; }).catch(() => { });
    }, [ja]);
    useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);
    // localStorage / speechSynthesis 都是 只有瀏覽器有,預先產生 HTML 時讀不到,mount 後補同步。
    /* eslint-disable react-hooks/set-state-in-effect */
    useEffect(() => {
        setMutedState(vocabSound.isMuted());
        setCanTts(canSpeak());
        const prefs = loadPrefs(10);
        setDurationMin(prefs.duration);
        setLastMode(prefs.lastMode);
        setAutoSpeak(prefs.autoSpeak);
        if (!isMember) setGuest(loadGuestStats(language));
    }, [isMember, language]);
    const dailyDate = daily?.date;
    useEffect(() => {
        if (dailyDate) setDailyRecord(loadDailyRecord(language, dailyDate));
    }, [language, dailyDate]);
    /* eslint-enable react-hooks/set-state-in-effect */

    function toggleMute() {
        const next = !muted;
        setMutedState(next);
        vocabSound.setMuted(next);
    }

    function toggleAutoSpeak() {
        const next = !autoSpeak;
        setAutoSpeak(next);
        savePrefs({ duration: durationMin, lastMode, autoSpeak: next });
    }

    function pickDuration(d: number) {
        setDurationMin(d);
        savePrefs({ duration: d, lastMode, autoSpeak });
    }

    const say = useCallback((text: string | null | undefined) => {
        if (text) speak(text, language);
    }, [language]);

    /**
     * 依當前搜尋條件抓錯題本;page 1 為重抓,其他為「載入更多」。
     *
     * 帶請求序號閘:fetcher 沒有 abort,在回應端裁決 ——
     * 否則「載入更多」慢回時會把之後換過條件的結果接在後面,拼出一份混合清單。
     */
    const fetchMistakes = useCallback((query: MistakeQuery, page: number) => {
        if (!isMember) return;
        const seq = ++mistakeSeqRef.current;
        setMistakeLoading(true);
        setMistakeError(false);
        getVocabMistakes({ language, ...query, page, per_page: MISTAKE_PAGE_SIZE })
            .then(res => {
                if (seq !== mistakeSeqRef.current) return;
                setMistakes(prev => (page > 1 && prev
                    ? { ...res, data: [...prev.data, ...res.data] }
                    : res));
            })
            .catch(() => { if (seq === mistakeSeqRef.current) setMistakeError(true); })
            .finally(() => { if (seq === mistakeSeqRef.current) setMistakeLoading(false); });
    }, [isMember, language]);

    // 搜尋輸入 debounce;條件一變就從第一頁重抓
    useEffect(() => {
        if (!isMember) return;
        const trimmed = searchInput.trim();
        if (trimmed === mistakeQuery.q) return;
        const id = setTimeout(() => setMistakeQuery(q => ({ ...q, q: trimmed })), SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(id);
    }, [searchInput, mistakeQuery.q, isMember]);

    // 首次 render 用頁面載入時抓好的資料,不重抓;之後條件變才打
    const firstQueryRef = useRef(true);
    useEffect(() => {
        if (firstQueryRef.current) {
            firstQueryRef.current = false;
            return;
        }
        fetchMistakes(mistakeQuery, 1);
    }, [mistakeQuery, fetchMistakes]);

    function refreshAfterRun() {
        if (!isMember) return; // 訪客不打會員端點(會 401 轉登入);訪客局也不落地、榜不會變
        getVocabMe(language).then(setMe).catch(() => { });
        fetchMistakes(mistakeQuery, 1);
        getVocabLeaderboard(language, boardPeriod).then(setBoard).catch(() => { });
    }

    function switchBoardPeriod(period: VocabLeaderboardPeriod) {
        if (period === boardPeriod || boardLoading) return;
        setBoardPeriod(period);
        setBoardLoading(true);
        setBoardError(false);
        getVocabLeaderboard(language, period)
            .then(setBoard)
            .catch(() => setBoardError(true))
            .finally(() => setBoardLoading(false));
    }

    function handleSpellChange(v: string) {
        if (ja && toKanaRef.current && !composingRef.current) {
            setSpellInput(toKanaRef.current(v, { IMEMode: true }));
        } else {
            setSpellInput(v);
        }
    }

    /** 一局結束的共用收尾:訪客只累加本機紀錄,會員重抓伺服器資料 */
    function settle(runResult: VocabRunResult) {
        setResult(runResult);
        setPhase("finished");
        if (mode === "daily" && daily) {
            const rec: DailyRecord = {
                date: daily.date,
                correct: runResult.correct_count,
                total: gridRef.current.length,
                maxCombo: runResult.max_combo,
                secs: Math.round((Date.now() - runStartRef.current) / 1000),
                grid: gridRef.current,
            };
            saveDailyRecord(language, rec);
            setDailyRecord(rec);
            // 刷新今日榜(拿自己的名次)
            fetch(`/api/vocab/daily?language=${language}`, { cache: "no-store" })
                .then(r => (r.ok ? r.json() as Promise<VocabDaily> : Promise.reject(new Error(String(r.status)))))
                .then(setDaily)
                .catch(() => { });
        }
        if (isMember) {
            refreshAfterRun();
        } else if (mode !== "review") {
            setGuest(addGuestRun(language, {
                correctCount: runResult.correct_count,
                expGained: runResult.exp_gained,
            }));
        }
    }

    /** 套用被回饋畫面攔住的下一步(倒數到了或使用者主動跳過) */
    const advance = useCallback(() => {
        const next = pendingRef.current;
        if (!next) return;
        pendingRef.current = null;
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        setFeedback(null);
        setLifeGained(false);
        setRemoved([]);
        setSpellInput("");
        if (next.finished && next.result) {
            // 本題結束對局:一定顯示結算(endedRef 已設,不可用來擋這裡)
            settle(next.result); // 升級／新紀錄的音效由結算卡掛載時播(倒數結束的路徑也一樣)
        } else if (!endedRef.current && next.question) {
            // 未結束才換下一題;若期間被倒數結束則不動,交給 timeUp 的結算
            setQuestion(next.question);
            setQSeq(n => n + 1);
        }
        // settle 依賴一票 state setter 與 mode,拆出來只會讓 deps 更長
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isMember, language, mode, mistakeQuery, boardPeriod, daily]);

    /** 請伺服器結算。失敗時對局還留在伺服器，畫面給「再結算一次」 */
    async function finish() {
        setEnding(true);
        const res = await callAction(() => finishVocabRun(runIdRef.current));
        setEnding(false);
        setFinishFailed(!res.ok);
        if (res.ok && res.data.result) {
            setFeedback(null);
            settle(res.data.result);
        }
    }

    async function timeUp() {
        if (endedRef.current) return;
        endedRef.current = true;
        setEndedByTime(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        pendingRef.current = null;
        vocabSound.timeUp();
        await finish();
    }

    // 「結束這局」上膛 3 秒沒再按就自動取消
    useEffect(() => {
        if (!quitArmed) return;
        const id = setTimeout(() => setQuitArmed(false), 3000);
        return () => clearTimeout(id);
    }, [quitArmed]);

    /** 玩家主動結束：第一次按只上膛，再按一次才結算（流程同 timeUp，只是不播時間到的音效） */
    async function quit() {
        if (!quitArmed) {
            setQuitArmed(true);
            return;
        }
        setQuitArmed(false);
        if (endedRef.current) return;
        endedRef.current = true;
        if (timerRef.current) clearTimeout(timerRef.current);
        pendingRef.current = null;
        await finish();
    }

    // 進拼字題自動聚焦輸入框
    useEffect(() => {
        if (phase === "playing" && question?.kind === "spelling" && !feedback) {
            inputRef.current?.focus();
        }
    }, [phase, question, feedback]);

    // 自動發音:選擇題出題時唸題目;拼字題、讀音題、反向題要等作答後才唸(先唸等於報答案)。靜音時不唸
    const speakNow = canTts && autoSpeak && !muted && phase === "playing";
    useEffect(() => {
        if (speakNow && question?.kind === "choice" && !feedback) say(question.word);
    }, [speakNow, question, feedback, say]);
    useEffect(() => {
        if (speakNow && question?.kind === "spelling" && feedback?.correctText) say(feedback.correctText);
        if (speakNow && question?.kind === "reading" && feedback?.reading) say(feedback.reading);
        if (speakNow && question?.kind === "reverse" && feedback?.correctChoiceIndex != null) {
            say(question.options?.[feedback.correctChoiceIndex]);
        }
    }, [speakNow, question, feedback, say]);

    // 倒數最後 10 秒每秒輕敲一聲(remaining 同值不會重 render,所以一秒只響一次)
    useEffect(() => {
        if (phase === "playing" && hasTimer(mode) && remaining > 0 && remaining <= 10) vocabSound.tick();
    }, [phase, mode, remaining]);

    // 限時模式:本地倒數,歸零呼叫 finish 結算
    useEffect(() => {
        if (phase !== "playing" || !hasTimer(mode)) return;
        const deadline = deadlineRef.current;
        if (!deadline) return;
        const tick = () => {
            const rem = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
            setRemaining(rem);
            if (rem <= 0) {
                clearInterval(iv);
                void timeUp();
            }
        };
        tick();
        const iv = setInterval(tick, 500);
        return () => clearInterval(iv);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phase, mode]);

    async function start(runMode: VocabRunMode) {
        vocabSound.warmup(); // 使用者手勢內解 autoplay 鎖
        setBusy(true);
        setStarting(runMode);
        setError(false);
        try {
            const started = await callAction(() => startVocabRun(runMode, hasTimer(runMode) ? durationMin : undefined, language));
            if (!started.ok) {
                setError(true);
                return;
            }
            const res = started.data;
            endedRef.current = false;
            setFinishFailed(false);
            pendingRef.current = null;
            setEndedByTime(false);
            runIdRef.current = res.run_id;
            deadlineRef.current = res.remaining_secs != null ? Date.now() + res.remaining_secs * 1000 : null;
            setMode(res.mode);
            setLives(res.lives);
            setTotal(res.total ?? 0);
            setRemaining(res.remaining_secs ?? 0);
            setTimeTotal(res.remaining_secs ?? 0);
            setCombo(0);
            setLifeGained(false);
            setItems(res.items ?? 0);
            setRemoved([]);
            setMissed([]);
            setQSeq(n => n + 1);
            gridRef.current = "";
            runStartRef.current = Date.now();
            setRunExp(0);
            setQuestion(res.question);
            setFeedback(null);
            setResult(null);
            setSpellInput("");
            setPhase("playing");
            setLastMode(res.mode);
            savePrefs({ duration: durationMin, lastMode: res.mode, autoSpeak });
        } finally {
            setBusy(false);
            setStarting(null);
        }
    }

    /** 回入口:答案一直送不出去時放棄這局用,結算卡的「回選單」也用這支 */
    function abort() {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
        pendingRef.current = null;
        endedRef.current = true;
        setFeedback(null);
        setQuestion(null);
        setResult(null);
        setError(false);
        setPhase("idle");
    }

    async function submit(input: { choice_index?: number; text?: string }) {
        if (busy || feedback || endedRef.current) return;
        setBusy(true);
        setSending({ choice: input.choice_index ?? null });
        setError(false);
        try {
            const answered = await callAction(() => answerVocabRun(runIdRef.current, { ...input, number: question?.number }));
            if (!answered.ok) {
                setError(true);
                return;
            }
            const res = answered.data;
            if (res.finished) endedRef.current = true; // 立即封鎖倒數,避免重複結算
            const gainedLife = res.lives > lives;
            if (gainedLife) {
                vocabSound.lifeGained();
            } else if (res.correct) {
                if (isComboMilestone(res.combo)) vocabSound.comboMilestone(); else vocabSound.correct(res.combo);
            } else if (res.lives < lives) {
                vocabSound.lifeLost();
            } else {
                vocabSound.wrong();
            }
            setLives(res.lives);
            setLifeGained(gainedLife);
            setItems(res.items ?? 0);
            gridRef.current += res.correct ? "1" : "0";
            if (!res.correct) {
                setMissed(m => addMissed(m, { word: res.word ?? "", reading: res.reading ?? null, meaning: res.meaning_zh ?? null }));
            } else if (question?.revenge) {
                setMissed(m => markRedeemed(m, res.word));
            }
            setCombo(res.combo);
            setRunExp(res.run_exp);
            setFeedback({
                correct: res.correct,
                selectedIndex: input.choice_index ?? null,
                correctChoiceIndex: res.correct_choice_index ?? null,
                correctText: res.correct_text ?? null,
                reading: res.reading ?? null,
                meaning: res.meaning_zh ?? null,
                speedBonus: res.speed_bonus ?? 0,
                revengeBonus: res.revenge_bonus ?? 0,
                gainedExp: res.gained_exp,
                answer: input.text ?? null,
            });
            pendingRef.current = {
                finished: res.finished,
                result: res.result ?? null,
                question: res.question ?? null,
            };
            timerRef.current = setTimeout(advance, res.correct ? FEEDBACK_MS_CORRECT : FEEDBACK_MS_WRONG);
        } finally {
            setBusy(false);
            setSending(null);
        }
    }

    /** 用道具:刪去兩個錯誤選項 / 跳過這題(換題不計答題、不斷連對) */
    async function applyItem(kind: VocabAssistKind) {
        if (busy || feedback || endedRef.current || items <= 0) return;
        setBusy(true);
        setUsingItem(kind);
        setError(false);
        const res = await callAction(() => assistVocabRun(runIdRef.current, kind));
        setBusy(false);
        setUsingItem(null);
        if (!res.ok) {
            setError(true);
            return;
        }
        setItems(res.data.items);
        if (res.data.removed) setRemoved(res.data.removed);
        if (res.data.question) {
            setQuestion(res.data.question);
            setQSeq(n => n + 1);
            setRemoved([]);
            setSpellInput("");
        }
    }

    // 鍵盤操作:回饋中 Enter/Space 立刻續題,選擇題 1–4 直接作答
    useEffect(() => {
        if (phase !== "playing") return;
        const onKey = (e: KeyboardEvent) => {
            if (feedback) {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    advance();
                }
                return;
            }
            if (busy || !question || question.kind === "spelling") return;
            const picked = Number(e.key);
            if (Number.isInteger(picked) && picked >= 1 && picked <= (question.options?.length ?? 0) && !removed.includes(picked - 1)) {
                e.preventDefault();
                void submit({ choice_index: picked - 1 });
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
        // submit 每次 render 都是新的 closure,但它讀的都是最新 state,不需要進 deps
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [phase, feedback, question, busy, advance, removed]);

    const reviewableCount = mistakes?.reviewable ?? 0;
    const bestOf = (m: VocabRunMode) => me?.bests.find(b => b.mode === m);
    const mistakeBook = isMember && (
        <MistakeBook page={mistakes} query={mistakeQuery} searchInput={searchInput}
            loading={mistakeLoading} error={mistakeError} canTts={canTts} ja={ja}
            onSearch={setSearchInput}
            onQuery={patch => setMistakeQuery(q => ({ ...q, ...patch }))}
            // 已載入的每一頁（最後一頁以外）都是滿的，下一頁 = 已載入頁數 + 1
            onMore={() => fetchMistakes(mistakeQuery, Math.floor((mistakes?.data.length ?? 0) / MISTAKE_PAGE_SIZE) + 1)}
            onSpeak={say} t={t} />
    );
    const leaderboardCard = board && (
        <LeaderboardCard board={board} period={boardPeriod} loading={boardLoading} error={boardError}
            isMember={isMember} onPeriod={switchBoardPeriod} t={t} />
    );

    // 每日挑戰分享文字(成績格只在本機,要 mount 後才有 record,所以 window 一定在)
    const shareText = dailyRecord && typeof window !== "undefined"
        ? dailyShareText(
            t("dailyShareHeader", {
                lang: ja ? t("langJa") : t("langEn"), date: dailyRecord.date,
                correct: dailyRecord.correct, total: dailyRecord.total,
                combo: dailyRecord.maxCombo, time: fmtTime(dailyRecord.secs),
            }),
            dailyRecord.grid,
            `${window.location.origin}/${locale}${pagePath}`,
        )
        : null;
    const dailyPlayed = !!dailyRecord || !!daily?.played;

    if (phase === "playing" && question) {
        const fxClass = feedback ? (feedback.correct ? "fx-pop" : "fx-shake") : "";
        return (
            <div className="flex flex-col gap-6">
                {/* 手機寬度擠不下「命／題號／連對／EXP」+ 三顆按鈕:按鈕移到上一列靠右,狀態列獨佔一行 */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div className="order-2 basis-full min-w-0 sm:order-1 sm:basis-auto sm:flex-1">
                        {mode === "review"
                            ? <ReviewHeader number={question.number} total={total} t={t} />
                            : <PlayHeader mode={mode} lives={lives} combo={combo} runExp={runExp} lifeGained={lifeGained}
                                total={mode === "daily" ? total : undefined}
                                number={question.number} remaining={remaining} timeTotal={timeTotal} t={t} />}
                    </div>
                    <div className="order-1 ml-auto flex items-center gap-3 sm:order-2">
                        {canTts && <AutoSpeakButton on={autoSpeak} onToggle={toggleAutoSpeak} t={t} />}
                        <MuteButton muted={muted} onToggle={toggleMute} t={t} />
                        <QuitButton armed={quitArmed} disabled={busy} ending={ending} onClick={() => void quit()} t={t} />
                    </div>
                </div>
                {/* 回饋期間整塊可點 = 立刻續題 */}
                <div className={`relative ${fxClass}`} onClick={feedback ? advance : undefined}>
                    {/* key = 換題序號(不是題號,見 qSeq):換題時重新掛載,播一次滑入。
                        key 一定要帶前綴:跟下面連對字樣同一層,純數字會撞(第 5 題剛好 5 連對 → 兩個 key="5",舊卡片殘留) */}
                    <div key={`q${qSeq}`} className="fx-slide-in flex flex-col gap-2">
                    {question.revenge && <RevengeBadge t={t} />}
                    {/* 快答計時條;複習不計經驗,不給 */}
                    {mode !== "review" && <SpeedBar kind={question.kind} hidden={!!feedback} t={t} />}
                    {question.kind !== "spelling" ? (
                        <ChoiceCard question={question} feedback={feedback} busy={busy || ending} sending={sending?.choice ?? null} ja={ja} t={t}
                            canTts={canTts} onSpeak={say} removed={removed}
                            onPick={(i) => submit({ choice_index: i })} />
                    ) : (
                        <SpellingCard question={question} feedback={feedback} busy={busy || ending} sending={sending !== null} ja={ja} t={t}
                            canTts={canTts} onSpeak={say}
                            value={spellInput} onChange={handleSpellChange} inputRef={inputRef}
                            composingRef={composingRef}
                            onSubmit={() => { if (spellInput.trim()) submit({ text: spellInput }); }} />
                    )}
                    </div>
                    {feedback?.correct && feedback.gainedExp > 0 && (
                        // 放右上角:作答後計時條隱藏,那一列是空的;置中會疊到回頭題標籤或題目字
                        <span className="fx-float pointer-events-none absolute right-2 top-0 text-primary-500 font-bold text-lg">
                            +{feedback.gainedExp} EXP
                        </span>
                    )}
                    {/* 回命一定落在 10 的倍數連對 = 里程碑,兩行併成同一塊字樣,不各飄各的疊在選項上 */}
                    {feedback?.correct && isComboMilestone(combo) && (
                        <span key={`combo${combo}`} className="fx-combo pointer-events-none absolute left-1/2 top-1/3 flex -translate-x-1/2 flex-col items-center whitespace-nowrap font-extrabold">
                            <span className="text-3xl text-orange-500 drop-shadow-[0_2px_6px_rgba(249,115,22,0.5)]">
                                {t("comboMilestone", { count: combo })}
                            </span>
                            {lifeGained && (
                                <span className="text-2xl text-red-500 drop-shadow-[0_2px_6px_rgba(239,68,68,0.5)]">
                                    {t("lifeGained")}
                                </span>
                            )}
                        </span>
                    )}
                </div>
                {hasExtras(mode) && (
                    <ItemBar items={items} disabled={busy || ending || !!feedback} using={usingItem}
                        canFifty={question.kind !== "spelling" && removed.length === 0}
                        onFifty={() => void applyItem("fifty")} onSkip={() => void applyItem("skip")} t={t} />
                )}
                {(error || finishFailed) && (
                    <div className="flex flex-col items-center gap-2">
                        <ErrorNote t={t} />
                        {finishFailed && (
                            <PublicPendingButton pending={ending} onClick={() => void finish()}
                                className="inline-flex items-center gap-2 rounded-md bg-primary-700 px-4 py-2 text-sm text-white transition-colors hover:bg-primary-800">
                                {t("retryFinish")}
                            </PublicPendingButton>
                        )}
                        <button onClick={abort} disabled={ending}
                            className="text-sm text-primary-700 dark:text-primary-400 hover:underline">
                            {t("backToMenu")}
                        </button>
                    </div>
                )}
            </div>
        );
    }

    if (phase === "finished" && result) {
        return (
            <div className="flex flex-col gap-6">
                <VocabHeading ja={ja} t={t} />
                {mode === "review"
                    ? <ReviewResultCard result={result} busy={busy} onAgain={() => start("review")}
                        onMenu={abort} t={t} />
                    : <ScoredResultCard timeUp={endedByTime} daily={mode === "daily"} result={result} busy={busy}
                        isMember={isMember} loginHref={loginHref}
                        onAgain={mode === "daily" ? undefined : () => start(mode)} onMenu={abort} t={t} />}
                {mode === "daily" && dailyRecord && shareText && (
                    <DailyResultCard record={dailyRecord} rank={daily?.me?.rank ?? null} shareText={shareText} t={t} />
                )}
                {mode !== "review" && <MissedWordsCard missed={missed} ja={ja} canTts={canTts} onSpeak={say} t={t} />}
                {me && <LevelCard me={me} t={t} />}
                {!isMember && guest && <GuestStatsCard stats={guest} t={t} />}
                {leaderboardCard}
                {mistakeBook}
            </div>
        );
    }

    // idle:入口畫面
    const reviewDisabled = !isMember || reviewableCount === 0;
    return (
        <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-start justify-between gap-x-2">
                <VocabHeading ja={ja} t={t} />
                <Link href={ja ? "/vocab" : "/vocab-ja"}
                    className="shrink-0 py-2 text-sm text-primary-700 dark:text-primary-400 hover:underline">
                    {ja ? t("switchToEn") : t("switchToJa")}
                </Link>
            </div>
            {me ? <LevelCard me={me} t={t} /> : <GuestBanner loginHref={loginHref} t={t} />}
            {!isMember && guest && guest.runs > 0 && <GuestStatsCard stats={guest} t={t} />}
            {/* 預先產生的 HTML 還沒有資料：先佔住每日挑戰卡的高度，資料到了下面的按鈕才不會往下跳 */}
            {import.meta.env.SSR && <div className="h-23.5 shrink-0 animate-pulse rounded-xl bg-white shadow-sm dark:bg-neutral-800" />}
            {daily && (
                <DailyCard daily={daily} record={dailyRecord} played={dailyPlayed} busy={busy} starting={starting === "daily"}
                    shareText={shareText} onStart={() => start("daily")} t={t} />
            )}
            <div className="bg-white dark:bg-neutral-800 rounded-xl p-4 sm:p-6 shadow-sm flex flex-col gap-5">
                <div className="grid grid-cols-2 gap-3">
                    <ModeButton label={t("modeSurvival")} desc={t("modeSurvivalDesc")}
                        best={bestOf("survival")?.correct_count} busy={busy} starting={starting === "survival"} last={lastMode === "survival"}
                        onClick={() => start("survival")} t={t} />
                    <ModeButton label={t("modeTimedSurvival")} desc={t("modeTimedSurvivalDesc")}
                        best={bestOf("timed_survival")?.correct_count} busy={busy} starting={starting === "timed_survival"} last={lastMode === "timed_survival"}
                        onClick={() => start("timed_survival")} t={t} />
                    <ModeButton label={t("modeTimed")} desc={t("modeTimedDesc")}
                        best={bestOf("timed")?.correct_count} busy={busy} starting={starting === "timed"} last={lastMode === "timed"}
                        onClick={() => start("timed")} t={t} />
                    <button
                        onClick={() => start("review")}
                        disabled={busy || reviewDisabled}
                        aria-busy={starting === "review" || undefined}
                        title={!isMember ? t("loginToReview") : reviewableCount === 0 ? t("noReview") : undefined}
                        className="flex flex-col items-center justify-center gap-1 px-2 py-4 sm:px-4 rounded-lg border border-primary-500 text-primary-700 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-950 font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                        <span className="flex items-center gap-1">{starting === "review" ? <Loader2 size={18} className="animate-spin" /> : <BookOpenCheck size={18} className="shrink-0" />}{t("reviewMistakes", { count: isMember ? reviewableCount : 0 })}</span>
                        <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">{isMember ? t("reviewMode") : t("memberOnly")}</span>
                    </button>
                </div>

                {/* 限時模式共用的時長選擇 */}
                {/* flex-wrap + nowrap：英文「3 min」「Time limit」在手機上會被擠成兩行 */}
                <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
                    <Clock size={16} className="text-neutral-400" />
                    <span className="whitespace-nowrap text-neutral-500 dark:text-neutral-400">{t("timeLimit")}</span>
                    {DURATIONS.map(d => (
                        <button
                            key={d}
                            onClick={() => pickDuration(d)}
                            aria-pressed={durationMin === d}
                            className={`whitespace-nowrap px-3 py-1.5 rounded-full border transition-colors ${durationMin === d
                                ? "border-primary-700 bg-primary-700 text-white"
                                : "border-neutral-200 dark:border-neutral-600 hover:border-primary-400"}`}
                        >
                            {t("minutes", { n: d })}
                        </button>
                    ))}
                </div>

                <details className="text-sm text-neutral-500 dark:text-neutral-400">
                    <summary className="cursor-pointer font-medium text-neutral-600 dark:text-neutral-300">
                        {t("rulesToggle")}
                    </summary>
                    <p className="mt-2 leading-relaxed">{t(ja ? "rulesJa" : "rules")}</p>
                    <p className="mt-1 leading-relaxed">{t("rulesExtras")}</p>
                    <p className="mt-1 leading-relaxed">{t("keyboardHint")}</p>
                </details>

                {error && <ErrorNote t={t} />}
            </div>
            {leaderboardCard}
            {mistakeBook}
        </div>
    );
}
