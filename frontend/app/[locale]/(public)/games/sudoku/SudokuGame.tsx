"use client";

import { useTranslations } from 'next-intl';
import PageShell from '@/components/page-shell';
import PageTitle from '@/components/page-title';
import { cn } from '@/libs/cn';
import { ConfirmTwiceButton } from '../_shared/ConfirmTwice';
import { HowToPlayButton } from '../_shared/HowToPlay';
import { toDigits } from './engine/codec';
import { Menu } from './ui/Menu';
import { Play } from './ui/Play';
import { SoundButton } from './ui/SoundButton';
import { CARD } from './ui/styles';
import { useSudoku } from './useSudoku';

export default function SudokuGame() {
    const t = useTranslations('Sudoku');
    const sudoku = useSudoku();
    const { status, save, playing, actions } = sudoku;
    const game = playing && save ? save.games[playing] : null;

    return (
        <PageShell className="flex flex-col gap-4">
            <PageTitle
                title={t('title')}
                description={t('subtitle')}
                actions={<><HowToPlayButton title={t('title')} rules={t.raw('rules') as string[]} /><SoundButton /></>}
            />

            {status === 'loading' && (
                <div className="flex flex-col gap-4" aria-busy="true">
                    <span className="sr-only">{t('loading')}</span>
                    <div className="h-32 animate-pulse rounded-xl bg-neutral-200 dark:bg-neutral-800" />
                    <div className="h-56 animate-pulse rounded-xl bg-neutral-200 dark:bg-neutral-800" />
                </div>
            )}

            {status === 'broken' && (
                <section className={cn(CARD, 'flex flex-col items-start gap-3')} role="alert">
                    <h2 className="font-semibold">{t('brokenTitle')}</h2>
                    <p className="text-sm">{t('brokenBody')}</p>
                    <ConfirmTwiceButton label={t('reset')} armedLabel={t('resetConfirm')} onConfirm={actions.reset} />
                </section>
            )}

            {sudoku.saveError && (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-300" role="status">
                    {t('saveFailed')}
                </p>
            )}

            {status === 'ready' && save && (game
                ? (
                    <Play
                        // 換題目就整個重來（選取格、筆記模式）
                        key={`${game.mode}:${toDigits(game.givens)}`}
                        game={game}
                        records={save.records}
                        today={sudoku.today}
                        paused={sudoku.paused}
                        pendingMs={sudoku.pendingMs}
                        hint={sudoku.hint}
                        newBest={sudoku.newBest}
                        actions={actions}
                    />
                )
                : <Menu save={save} today={sudoku.today} actions={actions} />)}
        </PageShell>
    );
}
