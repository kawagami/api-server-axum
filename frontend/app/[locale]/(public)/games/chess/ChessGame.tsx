"use client";

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { GameFrame } from '../_shared/GameFrame';
import { useGameRoom } from '../_shared/useGameRoom';
import { sound } from '../_shared/sound';
import { BLACK_DOT } from '../_shared/dots';
import { ChessBoard } from './ChessBoard';
import {
    applyMove, initialBoard, key, xiangqiNotation,
    type Board as BoardModel, type Side, type Square,
} from './chess-logic';

const SIDES = ['red', 'black'] as const;

interface MoveMade { from: Square; to: Square; }

export default function ChessGame() {
    const t = useTranslations('Chess');

    const [board, setBoard] = useState<BoardModel>(() => initialBoard());
    const [lastMove, setLastMove] = useState<MoveMade | null>(null);
    const [checkSide, setCheckSide] = useState<Side | null>(null);

    // board 鏡像供 WS callback（非 render）判斷吃子、寫記法。收到走步時**同步**更新 ——
    // 用 effect 跟著 render 更新的話，兩手連續到達（render 前）時第二手會拿到舊局面
    const boardRef = useRef(board);
    const resetBoard = () => {
        boardRef.current = initialBoard();
        setBoard(boardRef.current);
    };

    const room = useGameRoom('chess', SIDES, {
        onMatchFound: () => {
            resetBoard();
            setLastMove(null);
            setCheckSide(null);
        },
        onMoveMade: (data) => {
            const { from, to } = data as MoveMade;
            if (boardRef.current.has(key(to[0], to[1]))) sound.capture(); else sound.move();
            boardRef.current = applyMove(boardRef.current, from, to);
            setBoard(boardRef.current);
            setLastMove({ from, to });
            setCheckSide(null);
        },
        onCheck: (data) => setCheckSide((data as { side: Side }).side),
        // 在 onMoveMade 之前呼叫，boardRef 還是走子前的局面
        formatMove: (data) => {
            const { from, to } = data as MoveMade;
            return xiangqiNotation(boardRef.current, from, to) ?? `${from[0] + 1},${from[1] + 1}→${to[0] + 1},${to[1] + 1}`;
        },
    });

    const myColor = room.myColor as Side;
    const interactive = room.phase === 'playing' && room.turn === myColor && !room.pending;

    return (
        <GameFrame
            room={room}
            title={t('title')}
            rules={t.raw('rules') as string[]}
            sides={SIDES}
            sideLabel={(s) => t(s)}
            sideDotClass={(s) => (s === 'red' ? 'bg-red-600' : BLACK_DOT)}
            reasonLabel={(r) => t(`reason_${r}`)}
            extraStatus={checkSide && room.phase === 'playing'
                ? <span className="ml-2 font-semibold text-red-600 dark:text-red-400">{t('check')}</span>
                : null}
            board={
                <ChessBoard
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
