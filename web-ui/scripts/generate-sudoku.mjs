// 產生數獨題庫 games/sudoku/engine/puzzles.ts。平常不用跑；改了難度定義（engine/techniques.ts）才要重產。
// ⚠️ 重產會換掉每日一題（當天已經載入的人和之後的人題目不同），挑台北午夜前後部署。
// 用法：node scripts/generate-sudoku.mjs [每個難度幾題，預設 200] [種子]
import { writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// 引擎的相對 import 不帶副檔名（bundler 解析），Node 要自己補 .ts
registerHooks({
    resolve: (specifier, context, next) =>
        next(specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier) ? `${specifier}.ts` : specifier, context),
});

const ENGINE = new URL('../app/[locale]/(public)/games/sudoku/engine/', import.meta.url);
const load = name => import(new URL(name, ENGINE).href);
const { DIFFICULTIES } = await load('grid.ts');
const { createRng } = await load('rng.ts');
const { randomSolution, solveUnique } = await load('solver.ts');
const { gradeOf } = await load('techniques.ts');
const { encodePuzzle } = await load('codec.ts');

const perLevel = Number(process.argv[2] ?? 200);
const rng = createRng(Number(process.argv[3] ?? 20261217));
/** 挖到剩幾個提示就停；0 = 挖到不能再挖 */
const STOP_AT = { easy: () => 36 + rng.int(5), medium: () => 28 + rng.int(5), hard: () => 0, expert: () => 0 };

function dig(stopAt) {
    const puzzle = randomSolution(rng);
    let givens = 81;
    for (const cell of rng.shuffle(puzzle.map((_, i) => i))) {
        if (givens <= stopAt) break;
        const kept = puzzle[cell];
        puzzle[cell] = 0;
        if (solveUnique(puzzle)) givens--;
        else puzzle[cell] = kept;
    }
    return puzzle;
}

const bank = Object.fromEntries(DIFFICULTIES.map(d => [d, new Set()]));
for (const want of DIFFICULTIES) {
    let tries = 0;
    while (bank[want].size < perLevel) {
        tries++;
        const puzzle = dig(STOP_AT[want]());
        const grade = gradeOf(puzzle);
        if (grade && bank[grade].size < perLevel) bank[grade].add(encodePuzzle(puzzle));
    }
    console.log(`${want}: ${bank[want].size} 題（這輪挖了 ${tries} 盤）`);
}

const body = DIFFICULTIES.map(d => `    ${d}: [\n${[...bank[d]].map(p => `        '${p}',`).join('\n')}\n    ],`).join('\n');
writeFileSync(new URL('puzzles.ts', ENGINE), `// 由 scripts/generate-sudoku.mjs 產生，不要手改。格式見 codec.ts。

import type { Difficulty } from './grid';

export const PUZZLES: Record<Difficulty, readonly string[]> = {
${body}
};
`);
