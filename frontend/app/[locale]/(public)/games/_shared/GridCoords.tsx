import { BOARD_INK } from './BoardWood';

// 五子棋 / 圍棋的座標：欄用字母（跳過 I，避免和 1 / l 混淆 —— 圍棋通行慣例，五子棋跟著用同一套）、
// 列用數字（row 0 在下 = 1）。盤邊刻度、結局「最後幾手」、格子的 aria-label 三處共用，
// 以前三處都是「8,8」這種從 1 起算的座標，盤面又沒有刻度，對照不起來。
const LETTERS = 'ABCDEFGHJKLMNOPQRST';

export function gridCoord(col: number, row: number): string {
    return `${LETTERS[col] ?? col + 1}${row + 1}`;
}

/// 左側列號 + 下方欄字母。margin 要大於棋子半徑 + 字高，否則邊線上的子會蓋住刻度
export function GridCoordLabels({ size, margin, xy, fontSize }: {
    size: number;
    margin: number;
    xy: (col: number, row: number) => [number, number];
    fontSize: number;
}) {
    const items: React.ReactNode[] = [];
    for (let i = 0; i < size; i++) {
        const [x, yBottom] = xy(i, 0);
        items.push(<text key={`c${i}`} x={x} y={yBottom + margin - fontSize * 0.55}>{LETTERS[i]}</text>);
        const [xLeft, y] = xy(0, i);
        items.push(<text key={`r${i}`} x={xLeft - margin + fontSize * 0.75} y={y}>{i + 1}</text>);
    }
    return (
        <g aria-hidden="true" fill={BOARD_INK} fillOpacity={0.7} fontSize={fontSize}
            textAnchor="middle" dominantBaseline="central" pointerEvents="none" className="select-none">
            {items}
        </g>
    );
}
