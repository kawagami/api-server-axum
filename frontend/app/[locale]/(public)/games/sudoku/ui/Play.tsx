"use client";

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Eraser, Lightbulb, Pause, Pencil, Play as PlayIcon, Undo2, WandSparkles } from 'lucide-react';
import { cn } from '@/libs/cn';
import { ConfirmTwiceButton } from '../../_shared/ConfirmTwice';
import { streakOf, type Records } from '../engine/records';
import { remainingOf, type Game, type Hint } from '../engine/state';
import type { SudokuActions } from '../useSudoku';
import { Board } from './Board';
import { CARD, MUTED, PRIMARY_BTN, SECONDARY_BTN, formatTime } from './styles';

const ARROWS: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };

export function Play({ game, records, today, paused, pendingMs, hint, newBest, actions }: {
    game: Game; records: Records; today: string; paused: boolean; pendingMs: number; hint: Hint | null; newBest: boolean; actions: SudokuActions;
}) {
    const t = useTranslations('Sudoku');
    const [selected, setSelected] = useState(() => Math.max(0, game.values.indexOf(0)));
    const [noteMode, setNoteMode] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    // 從選單捲到下面才開局時，盤面會停在畫面上緣外；一開局就捲到盤面。
    // instant：蓋過 globals.css 的 smooth，畫面還在滑動時就點下去會點歪
    useEffect(() => { rootRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' }); }, []);

    const showHint = hint !== null && !paused;
    const time = formatTime(game.elapsedMs + pendingMs);

    /** 按完就消失的按鈕會把焦點丟到 body，鍵盤操作就斷了；按完把焦點還給盤面 */
    const focusBoard = () => {
        rootRef.current?.querySelector<HTMLElement>(`[data-cell="${selected}"]`)?.focus({ preventScroll: true });
    };

    const input = (digit: number, asNote: boolean) => (asNote ? actions.note : actions.place)(selected, digit);
    const askHint = () => {
        const cell = actions.hint();
        if (cell === null) return;
        focusBoard();
        setSelected(cell);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (paused) return;
        const key = e.key.toLowerCase();
        if (e.ctrlKey || e.metaKey) {
            if (key !== 'z' || e.shiftKey) return;
            actions.undo();
        } else if (e.altKey) return;
        else if (ARROWS[e.key]) {
            const [dr, dc] = ARROWS[e.key];
            const r = (Math.floor(selected / 9) + dr + 9) % 9;
            const c = ((selected % 9) + dc + 9) % 9;
            setSelected(r * 9 + c);
        // 用 code 不用 key：Shift + 數字的 key 是 !@#
        } else if (/^(Digit|Numpad)[1-9]$/.test(e.code)) input(Number(e.code.slice(-1)), noteMode !== e.shiftKey);
        else if (key === 'backspace' || key === 'delete' || key === '0') actions.erase(selected);
        else if (key === 'n') setNoteMode(!noteMode);
        else if (key === 'u') actions.undo();
        else if (key === 'h') askHint();
        else if (key === 'a') actions.fillNotes();
        else return;
        e.preventDefault();
    };

    return (
        <div ref={rootRef} className="flex flex-col gap-3" onKeyDown={game.done ? undefined : onKeyDown}>
            <div className="flex items-center justify-between gap-2">
                {/* 手機只留箭頭：日文的難度名稱長，320 寬會把暫停鈕擠出畫面 */}
                <button type="button" onClick={actions.toMenu} aria-label={t('toMenu')} className={cn(SECONDARY_BTN, 'flex items-center gap-1.5')}>
                    <ArrowLeft className="h-4 w-4" /><span className="hidden sm:inline">{t('toMenu')}</span>
                </button>
                <span className="min-w-0 text-center text-sm">
                    {game.mode === 'daily' && <span className={MUTED}>{t('dailyTitle')}・</span>}
                    {t(`difficulty.${game.difficulty}`)}
                </span>
                <div className="flex items-center gap-2">
                    <span className="min-w-12 text-right font-medium tabular-nums" role="timer" aria-label={t('elapsed', { time })}>{time}</span>
                    {!game.done && (
                        <button type="button" onClick={() => actions.setPaused(!paused)} aria-label={t(paused ? 'resume' : 'pause')} className={SECONDARY_BTN}>
                            {paused ? <PlayIcon className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                        </button>
                    )}
                </div>
            </div>

            <div className="flex flex-col gap-4 md:flex-row md:items-start">
                {/* 並排時盤面不超過畫面高（扣掉網站 header 與上面那排），橫放的手機才看得到整盤 */}
                <div className="mx-auto w-full max-w-md shrink-0 md:mx-0 md:max-w-[min(28rem,calc(100svh-(--spacing(33))))] lg:max-w-[min(32rem,calc(100svh-(--spacing(33))))]">
                    {paused
                        ? (
                            // 暫停時蓋住盤面，不能停著錶慢慢想
                            <div className="flex aspect-square w-full flex-col items-center justify-center gap-4 rounded-lg border-2 border-neutral-300 bg-neutral-100 dark:border-neutral-600 dark:bg-neutral-800">
                                <p className="font-medium">{t('paused')}</p>
                                <button type="button" className={PRIMARY_BTN} onClick={() => actions.setPaused(false)}>{t('resume')}</button>
                            </div>
                        )
                        : <Board game={game} selected={selected} hint={hint} onSelect={setSelected} />}
                </div>

                <div className="mx-auto flex w-full max-w-md flex-col gap-3 md:mx-0 md:min-w-0 md:flex-1">
                    {game.done
                        ? <Result game={game} records={records} today={today} newBest={newBest} actions={actions} />
                        : (
                            <>
                                {/* 手機上提示暫時取代按鍵區（高度相同）：接在下面的話小螢幕看不到，插在上面會把按鍵往下推 */}
                                <div className={cn('flex flex-col gap-3', showHint && 'max-md:hidden')}>
                                    <Pad
                                        game={game}
                                        noteMode={noteMode}
                                        disabled={paused}
                                        onDigit={d => input(d, noteMode)}
                                    />
                                    <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                                        <Tool icon={Undo2} label={t('undo')} disabled={paused || game.undo.length === 0} onClick={actions.undo} />
                                        <Tool icon={Eraser} label={t('erase')} disabled={paused} onClick={() => actions.erase(selected)} />
                                        <Tool icon={Pencil} label={t('notes')} disabled={paused} pressed={noteMode} onClick={() => setNoteMode(!noteMode)} />
                                        <Tool icon={WandSparkles} label={t('fillNotes')} title={t('fillNotesTitle')} disabled={paused} onClick={actions.fillNotes} />
                                        <Tool icon={Lightbulb} label={t('hint')} disabled={paused} onClick={askHint} />
                                    </div>
                                </div>
                                <div aria-live="polite" className={cn(showHint && 'max-md:min-h-36')}>
                                    {showHint && <HintCard hint={hint} onApply={() => { actions.applyHint(); focusBoard(); }} onDismiss={() => { actions.dismissHint(); focusBoard(); }} />}
                                </div>
                                <p className={cn('hidden text-xs pointer-fine:block', MUTED)}>{t('keys')}</p>
                                {game.undo.length > 0 && !paused && (
                                    <div className="flex justify-end">
                                        <ConfirmTwiceButton label={t('restart')} armedLabel={t('restartConfirm')} onConfirm={() => { actions.restart(); focusBoard(); }} />
                                    </div>
                                )}
                            </>
                        )}
                </div>
            </div>
        </div>
    );
}

/** 數字鍵，下方小字是還差幾個；填滿 9 個的變淡但仍可按（可能填錯要改） */
function Pad({ game, noteMode, disabled, onDigit }: { game: Game; noteMode: boolean; disabled: boolean; onDigit: (digit: number) => void }) {
    const t = useTranslations('Sudoku');
    return (
        <div className="grid grid-cols-9 gap-1 md:grid-cols-3 md:gap-2">
            {remainingOf(game.values).map((left, n) => (
                <button
                    key={n}
                    type="button"
                    disabled={disabled}
                    onClick={() => onDigit(n + 1)}
                    aria-label={t(noteMode ? 'padNote' : 'padDigit', { digit: n + 1, left })}
                    className={cn(
                        'flex touch-manipulation flex-col items-center rounded-lg border py-2 transition-colors disabled:opacity-50',
                        noteMode
                            ? 'border-dashed border-primary-700 bg-primary-50 hover:bg-primary-100 dark:border-primary-400 dark:bg-neutral-800 dark:hover:bg-neutral-700'
                            : 'border-neutral-300 bg-white hover:bg-neutral-100 dark:border-neutral-600 dark:bg-neutral-800 dark:hover:bg-neutral-700',
                        left === 0 && 'opacity-40',
                    )}
                >
                    <span className="text-xl leading-7 font-medium">{n + 1}</span>
                    <span className={cn('text-[0.65rem] leading-4 whitespace-nowrap tabular-nums sm:text-xs', MUTED)}>{t('padLeft', { left })}</span>
                </button>
            ))}
        </div>
    );
}

function Tool({ icon: Icon, label, title, pressed, disabled, onClick }: {
    icon: typeof Undo2; label: string; title?: string; pressed?: boolean; disabled: boolean; onClick: () => void;
}) {
    return (
        <button
            type="button"
            aria-pressed={pressed}
            aria-label={title}
            title={title}
            disabled={disabled}
            onClick={onClick}
            className={cn(
                'flex touch-manipulation flex-col items-center gap-1 rounded-lg border px-1 py-2 text-xs transition-colors disabled:opacity-50',
                pressed
                    ? 'border-primary-700 bg-primary-700 text-white hover:bg-primary-800'
                    : 'border-neutral-300 bg-white hover:bg-neutral-100 dark:border-neutral-600 dark:bg-neutral-800 dark:hover:bg-neutral-700',
            )}
        >
            <Icon className="h-5 w-5" />
            <span className="whitespace-nowrap">{label}</span>
        </button>
    );
}

function HintCard({ hint, onApply, onDismiss }: { hint: Hint; onApply: () => void; onDismiss: () => void }) {
    const t = useTranslations('Sudoku');
    const text = () => {
        if (hint.kind === 'wrong') return t('hintWrong');
        const { digit, technique, unit } = hint;
        if (technique === 'nakedSingle') return t('hintNakedSingle', { digit });
        if (technique === 'hiddenSingle') return t(unit === null || unit >= 18 ? 'hintBox' : unit < 9 ? 'hintRow' : 'hintCol', { digit });
        return t('hintTechnique', { digit, technique: t(`technique.${technique}`) });
    };

    return (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
            <p>{text()}</p>
            <div className="flex gap-2">
                <button type="button" onClick={onApply} className={PRIMARY_BTN}>{t(hint.kind === 'wrong' ? 'hintErase' : 'hintFill')}</button>
                <button type="button" onClick={onDismiss} className="px-3 py-2 hover:underline">{t('hintDismiss')}</button>
            </div>
        </div>
    );
}

function Result({ game, records, today, newBest, actions }: {
    game: Game; records: Records; today: string; newBest: boolean; actions: SudokuActions;
}) {
    const t = useTranslations('Sudoku');
    const best = records.best[game.difficulty];

    return (
        <section className={cn(CARD, 'flex flex-col gap-2')} role="status">
            <h2 className="text-lg font-semibold text-primary-700 dark:text-primary-400">{t('winTitle')}</h2>
            <p className="text-sm">{t('winBody', { difficulty: t(`difficulty.${game.difficulty}`), time: formatTime(game.elapsedMs), hints: game.hints })}</p>
            {newBest
                ? <p className="text-sm font-medium">{t('newBest')}</p>
                : best !== null && <p className={cn('text-sm', MUTED)}>{t('bestTime', { time: formatTime(best) })}</p>}
            {game.mode === 'daily' && <p className="text-sm">{t('streak', { count: streakOf(records.daily, today) })}</p>}
            <div className="mt-2 flex flex-wrap gap-2">
                {game.mode === 'free' && (
                    <button type="button" className={PRIMARY_BTN} onClick={() => actions.startFree(game.difficulty)}>
                        {t('again', { difficulty: t(`difficulty.${game.difficulty}`) })}
                    </button>
                )}
                <button type="button" className={SECONDARY_BTN} onClick={actions.toMenu}>{t('toMenu')}</button>
            </div>
        </section>
    );
}
