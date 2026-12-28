// 農場畫面的純展示常數：圖示、行動格分組、座位色。規則鏡射在 farm-rules.ts；
// 例外：ACTION_GAIN 的固定數量鏡射後端 farm/engine.rs，後端改了要一起改。
// ⚠️ emoji 只用 Emoji 11（含）以前的：Windows 10 的 Segoe UI Emoji 不認得 13 代（🪵🪨🛖），會顯示成方框。

export const RES_KEYS = ['wood', 'clay', 'reed', 'stone', 'grain', 'veg', 'food'] as const;
export const ANIMAL_KEYS = ['sheep', 'boar', 'cattle'] as const;

export const RES_ICON: Record<(typeof RES_KEYS)[number] | (typeof ANIMAL_KEYS)[number], string> = {
    wood: '🌳', clay: '🧱', reed: '🎋', stone: '⛰️', grain: '🌾', veg: '🥕', food: '🍲',
    sheep: '🐑', boar: '🐗', cattle: '🐄',
};

export const ACTION_ICON: Record<string, string> = {
    forest: '🌲', clay_pit: '🧱', reed: '🎋', quarry: '⛏️', river: '🎣',
    sheep_pen: '🐑', boar_pen: '🐗', cattle_pen: '🐄',
    grain_seeds: '🌾', veg_seeds: '🥕', plow: '🚜', sow: '🌱', fences: '🌿',
    build_rooms: '🏠', renovate: '🔨', family_growth: '👶',
    day_labor: '💪', start_player: '🥇',
};

/** 累積格取走的是哪種資源（徽章圖示用） */
export const ACCUM_RES: Record<string, keyof typeof RES_ICON> = {
    forest: 'wood', clay_pit: 'clay', reed: 'reed', quarry: 'stone', river: 'food',
    sheep_pen: 'sheep', boar_pen: 'boar', cattle_pen: 'cattle',
};

/** 行動板分組（涵蓋 wire 的 18 種 action） */
export const ACTION_GROUPS: { key: string; actions: string[] }[] = [
    { key: 'materials', actions: ['forest', 'clay_pit', 'reed', 'quarry', 'river'] },
    { key: 'animals', actions: ['sheep_pen', 'boar_pen', 'cattle_pen'] },
    { key: 'farmland', actions: ['plow', 'grain_seeds', 'veg_seeds', 'sow', 'fences'] },
    { key: 'home', actions: ['build_rooms', 'renovate', 'family_growth'] },
    { key: 'other', actions: ['day_labor', 'start_player'] },
];

export const HOUSE_ICON: Record<string, string> = { wood: '🏡', clay: '🏠', stone: '🏰' };

/** 座位色（遊戲資產色，同棋子色寫死；seat 0–3） */
export const SEAT_COLORS = [
    { dot: 'bg-sky-500', border: 'border-sky-500', text: 'text-sky-600 dark:text-sky-400' },
    { dot: 'bg-rose-500', border: 'border-rose-500', text: 'text-rose-600 dark:text-rose-400' },
    { dot: 'bg-amber-500', border: 'border-amber-500', text: 'text-amber-700 dark:text-amber-400' },
    { dot: 'bg-violet-500', border: 'border-violet-500', text: 'text-violet-600 dark:text-violet-400' },
] as const;

export const seatColor = (seat: number) => SEAT_COLORS[seat % SEAT_COLORS.length];

/** 行動的「收穫」飛到哪：資源格（飛 n 個該資源圖示；n 省略＝用累積量）、農場格或工人列（飛行動圖示 1 個） */
export type ActionGain =
    | { kind: 'res'; res: keyof typeof RES_ICON; n?: number }
    | { kind: 'grid' }
    | { kind: 'workers' };

export const ACTION_GAIN: Record<string, ActionGain> = {
    ...Object.fromEntries(Object.entries(ACCUM_RES).map(([a, res]) => [a, { kind: 'res', res }])),
    grain_seeds: { kind: 'res', res: 'grain', n: 1 },
    veg_seeds: { kind: 'res', res: 'veg', n: 1 },
    day_labor: { kind: 'res', res: 'food', n: 2 },
    start_player: { kind: 'res', res: 'food', n: 1 },
    plow: { kind: 'grid' }, sow: { kind: 'grid' }, fences: { kind: 'grid' },
    build_rooms: { kind: 'grid' }, renovate: { kind: 'grid' },
    family_growth: { kind: 'workers' },
};
