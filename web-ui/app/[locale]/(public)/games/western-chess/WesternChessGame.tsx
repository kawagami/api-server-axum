import { useRef, useState } from 'react';
import { useTranslations } from 'use-intl';
import { GameFrame } from '../_shared/GameFrame';
import { useGameRoom } from '../_shared/useGameRoom';
import { sound } from '../_shared/sound';
import { BLACK_DOT, WHITE_DOT } from '../_shared/dots';
import { WesternChessBoard } from './WesternChessBoard';
import { applyMove, initialBoard, type Cell, type WBoard, type WColor, type WMoveMade } from './wc-logic';

const SIDES = ['white', 'black'] as const;

export default function WesternChessGame() {
    const t = useTranslations('WesternChess');

    const [board, setBoard] = useState<WBoard>(() => initialBoard());
    const [lastMove, setLastMove] = useState<{ from: Cell; to: Cell } | null>(null);
    const [checkSide, setCheckSide] = useState<WColor | null>(null);

    const boardRef = useRef(board);
    // 同步更新，不能用 effect：兩手在畫面更新前連續到達時，第二手會拿到舊局面
    const commitBoard = (next: WBoard) => {
        boardRef.current = next;
        setBoard(next);
    };

    const room = useGameRoom('western_chess', SIDES, {
        onMatchFound: () => { commitBoard(initialBoard()); setLastMove(null); setCheckSide(null); },
        onMoveMade: (data) => {
            const d = data as WMoveMade;
            const { board: next, capture } = applyMove(boardRef.current, d);
            if (capture) sound.capture(); else sound.move();
            commitBoard(next);
            setLastMove({ from: d.from, to: d.to });
            setCheckSide(null);
        },
        onCheck: (data) => setCheckSide((data as { side: WColor }).side),
        formatMove: (data) => {
            const d = data as WMoveMade;
            const sq = ([c, r]: Cell) => `${'abcdefgh'[c]}${r + 1}`;
            return `${sq(d.from)}→${sq(d.to)}${d.promo ? `=${d.promo}` : ''}`;
        },
    });

    const myColor = room.myColor as WColor;
    const interactive = room.phase === 'playing' && room.turn === myColor && !room.pending;

    return (
        <GameFrame
            room={room}
            title={t('title')}
            rules={t.raw('rules') as string[]}
            sides={SIDES}
            sideLabel={(s) => t(s)}
            sideDotClass={(s) => (s === 'white' ? WHITE_DOT : BLACK_DOT)}
            reasonLabel={(r) => t(`reason_${r}`)}
            extraStatus={checkSide && room.phase === 'playing'
                ? <span className="ml-2 font-semibold text-red-600 dark:text-red-400">{t('check')}</span>
                : null}
            board={
                <WesternChessBoard
                    board={board}
                    myColor={myColor}
                    lastMove={lastMove}
                    checkSide={checkSide}
                    interactive={interactive}
                    hints={room.hints}
                    boardLabel={t('title')}
                    onMove={room.actions.sendMove}
                />
            }
        />
    );
}
