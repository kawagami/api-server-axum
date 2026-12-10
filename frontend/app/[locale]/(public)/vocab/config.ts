// 單字闖關的純常數(server 的 load.ts 與 client 的 vocab-client.tsx 共用,
// 所以這支不能 import 任何 server-only 或 client-only 模組)

/** 答後回饋停留毫秒;使用者按 Enter / 點畫面可提前跳過。
 *  答對短一點保持節奏,答錯留久一點讓人看清正解與讀音。
 *  ⚠️ 與後端 `services/vocab/engine.rs` 的 FEEDBACK_SECS_* 對齊:速度加成的計時從「回饋結束、題目出現」起算 */
export const FEEDBACK_MS_CORRECT = 1000;
export const FEEDBACK_MS_WRONG = 2200;

/** 限時模式可選時長(分鐘) */
export const DURATIONS = [3, 5, 10] as const;

/** 錯題本一次載入幾筆(後端上限 100) */
export const MISTAKE_PAGE_SIZE = 20;

/** 錯題本搜尋的 debounce 毫秒 */
export const SEARCH_DEBOUNCE_MS = 300;

/** 快答窗口(毫秒):這段時間內答對有速度加成。⚠️ 與後端 `speed_window_secs` 對齊(後端另有 1 秒網路寬限) */
export const SPEED_WINDOW_MS = { choice: 4000, spelling: 8000 } as const;

/** 道具持有上限(與後端 MAX_ITEMS 對齊,只用來畫格子) */
export const MAX_ITEMS = 3;
