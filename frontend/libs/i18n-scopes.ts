/**
 * 只送給特定 route segment 的 i18n namespace（key = `app/[locale]/(public)/` 底下的目錄）。
 *
 * `app/[locale]/layout.tsx` 送給 client 的 messages **扣掉這裡列的全部 namespace**；
 * 各 segment 的 `layout.tsx` 用 `<ScopedMessages segment="…">` 把自己那幾個補回來。
 * 整份字典每頁都送的話 zh-TW 約 67KB、ja 約 87KB（Colony 一個就占 1/7），分送後根層只剩約 8KB。
 *
 * 新增 client 元件用到的 namespace 時：
 * - 全站共用（Header / Common / Pagination …）→ 什麼都不用做，不在這裡的 namespace 預設全站都有
 * - 只有某功能用 → 加進該 segment 的陣列；該 segment 沒有 layout.tsx 就新建一支掛 `<ScopedMessages>`
 *
 * 漏補的後果是 client 端顯示 `Namespace.key` 原文（next-intl 的 fallback），不會 build 失敗 ——
 * 所以 `libs/i18n-scopes.test.ts` 會檢查：每個 segment 都有掛 `<ScopedMessages>` 的 layout，
 * 且列在這裡的 namespace 沒有被其他目錄的 `useTranslations` 用到。
 */
export const SCOPED_MESSAGES = {
    'games/avalon': ['GameLobby', 'Avalon'],
    'games/banqi': ['GameLobby', 'Banqi'],
    'games/chess': ['GameLobby', 'Chess'],
    'games/colony': ['GameLobby', 'Colony'],
    'games/farm': ['GameLobby', 'Farm'],
    'games/go': ['GameLobby', 'Go'],
    'games/gomoku': ['GameLobby', 'Gomoku'],
    'games/sudoku': ['GameLobby', 'Sudoku'],
    'games/western-chess': ['GameLobby', 'WesternChess'],
    'tools/convert-text': ['ConvertText'],
    'tools/fgo': ['FgoPlanner'],
    'tools/new-password': ['NewPassword'],
    'tools/roster': ['Roster'],
    'tools/timers': ['Alarm', 'Countdown', 'HourlyChime', 'Sedentary'],
    contact: ['Contact'],
    'food-log': ['FoodLog', 'FoodLogStats'],
    login: ['Login'],
    vocab: ['Vocab'],
    // vocab-ja 直接 render ../vocab/vocab-client
    'vocab-ja': ['Vocab'],
} as const satisfies Record<string, readonly string[]>;

export type ScopedSegment = keyof typeof SCOPED_MESSAGES;

const ALL_SCOPED = new Set<string>(Object.values(SCOPED_MESSAGES).flat());

/** 根層送給 client 的 messages：扣掉所有 segment 專屬的 namespace */
export function globalMessages<M extends Record<string, unknown>>(all: M): Partial<M> {
    return Object.fromEntries(Object.entries(all).filter(([ns]) => !ALL_SCOPED.has(ns))) as Partial<M>;
}

/** 某 segment 要補回的 messages */
export function segmentMessages(all: Record<string, unknown>, segment: ScopedSegment): Record<string, unknown> {
    return Object.fromEntries(SCOPED_MESSAGES[segment].map((ns) => [ns, all[ns]]));
}
