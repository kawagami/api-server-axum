"use client";

import { useId, useState } from 'react';
import { sound } from '../_shared/sound';
import { useBoardCursor } from '../_shared/useBoardCursor';
import { GridCoordLabels, gridCoord } from '../_shared/GridCoords';
import { isTouchPointer } from '../_shared/pointer';
import { BOARD_INK, PieceShadow, StoneDefs, WoodDefs, WoodSurface } from '../_shared/BoardWood';
import { key, SIZE, type Cell, type GBoard } from './gomoku-logic';

const CELL = 36;
const MARGIN = 38; // 含座標刻度（GridCoordLabels）的寬度
const W = (SIZE - 1) * CELL + 2 * MARGIN;
const H = W;
const R = 15; // 棋子半徑

// 星位（hoshi）座標
const STARS: Cell[] = [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]];

function xy(col: number, row: number): [number, number] {
    // 無視角翻轉（棋盤對稱）；row 0 在下
    return [MARGIN + col * CELL, MARGIN + (SIZE - 1 - row) * CELL];
}

export function GomokuBoard({
    board, lastMove, interactive, myColor, boardLabel, onMove,
}: {
    board: GBoard;
    lastMove: Cell | null;
    interactive: boolean;
    myColor: 'black' | 'white';
    boardLabel: string;
    onMove: (data: { at: Cell }) => void;
}) {
    // 觸控先預覽再確認：手指的命中面積比格子大，直接落子的誤觸率很高，而落子不可撤回
    const [confirm, setConfirm] = useState<Cell | null>(null);

    const play = (c: number, r: number, touch: boolean) => {
        if (!interactive) return;
        if (board.has(key(c, r))) return; // 已有子
        if (touch && !(confirm && confirm[0] === c && confirm[1] === r)) {
            setConfirm([c, r]);
            return;
        }
        setConfirm(null);
        onMove({ at: [c, r] });
    };

    const { cellProps } = useBoardCursor({
        cols: SIZE,
        rows: SIZE,
        enabled: interactive,
        initial: [(SIZE - 1) / 2, (SIZE - 1) / 2], // 天元
        onActivate: (c, r) => play(c, r, false),
        ariaLabel: (c, r) => {
            const stone = board.get(key(c, r));
            return `${gridCoord(c, r)}${stone ? (stone === 'black' ? ' ●' : ' ○') : ''}`;
        },
    });

    const uid = useId();
    const id = (name: string) => `${uid}-${name}`;

    const lines: React.ReactNode[] = [];
    for (let i = 0; i < SIZE; i++) {
        const [hx1, hy1] = xy(0, i);
        const [hx2, hy2] = xy(SIZE - 1, i);
        lines.push(<line key={`h${i}`} x1={hx1} y1={hy1} x2={hx2} y2={hy2} />);
        const [vx1, vy1] = xy(i, 0);
        const [vx2, vy2] = xy(i, SIZE - 1);
        lines.push(<line key={`v${i}`} x1={vx1} y1={vy1} x2={vx2} y2={vy2} />);
    }

    return (
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H}
            className="max-h-full max-w-full touch-manipulation select-none rounded-lg shadow-lg shadow-amber-950/30"
            role="group" aria-label={boardLabel}>
            <defs>
                <WoodDefs id={id} />
                <StoneDefs id={id} />
            </defs>

            <WoodSurface id={id} w={W} h={H} />

            <g stroke={BOARD_INK} strokeOpacity={0.75} strokeWidth={1.2} fill="none">{lines}</g>

            <GridCoordLabels size={SIZE} margin={MARGIN} xy={xy} fontSize={12} />

            {/* 星位 */}
            {STARS.map(([c, r], i) => {
                const [x, y] = xy(c, r);
                return <circle key={`s${i}`} cx={x} cy={y} r={3.5} fill={BOARD_INK} />;
            })}

            {/* 棋子 */}
            {Array.from(board.entries()).map(([k, color]) => {
                const [c, r] = k.split(',').map(Number);
                const [x, y] = xy(c, r);
                const isLast = !!lastMove && lastMove[0] === c && lastMove[1] === r;
                // 只有最後一手播落子動畫：新子 mount 時帶 class 才會播；中途進場／重連只有一顆會動
                return (
                    <g key={k} className={isLast ? 'piece-drop' : undefined}>
                        <PieceShadow id={id} x={x} y={y} r={R} />
                        <circle cx={x} cy={y} r={R} fill={`url(#${id(color)})`} />
                        {isLast && <circle cx={x} cy={y} r={R * 0.4} fill="none" strokeWidth={1.8}
                            stroke={color === 'black' ? '#f5f5f4' : '#1c1917'} />}
                    </g>
                );
            })}

            {/* 待確認的落點（觸控）：半透明預覽子 + 提示環，再點一次同一點才送出 */}
            {confirm && !board.has(key(confirm[0], confirm[1])) && (() => {
                const [x, y] = xy(confirm[0], confirm[1]);
                return (
                    <g pointerEvents="none">
                        <circle cx={x} cy={y} r={R} opacity={0.5} fill={`url(#${id(myColor)})`} />
                        <circle cx={x} cy={y} r={R + 4} className="fill-none stroke-amber-400" strokeWidth={2.5} />
                    </g>
                );
            })()}

            {/* 命中層（空點）：鍵盤可聚焦 + 指標按下 */}
            {Array.from({ length: SIZE * SIZE }, (_, idx) => {
                const c = idx % SIZE;
                const r = Math.floor(idx / SIZE);
                // **有子的點也要留命中元素**：它同時是鍵盤游標的落腳處，
                // 跳過的話方向鍵移到有子的點就 focus 不過去，游標與焦點分家、之後的方向鍵全失效。
                // 落子本身仍由 play() 擋掉（已有子直接 return）。
                const [x, y] = xy(c, r);
                return <circle key={`hit${idx}`} cx={x} cy={y} r={CELL / 2 - 1}
                    fill="transparent"
                    className={interactive && !board.has(key(c, r))
                        ? 'cursor-pointer'
                        : undefined}
                    onPointerDown={(e) => { sound.warmup(); play(c, r, isTouchPointer(e)); }}
                    {...cellProps(c, r)} />;
            })}
        </svg>
    );
}
