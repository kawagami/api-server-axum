/**
 * 排班頁各區塊共用的外觀。卡片與按鈕兩階跟其他 /tools 一致（見 ARCHITECTURE「/tools 各頁同一套外觀」），
 * 只是按鈕字級放大一階：這頁是為一位年紀較長的放射師做的，按鈕要大、字要清楚。
 */
export const CARD = "bg-white dark:bg-neutral-800 shadow-lg rounded-lg p-4 sm:p-6";
export const CARD_TITLE = "text-lg font-semibold text-neutral-800 dark:text-neutral-100";
export const LABEL = "text-sm font-medium text-neutral-700 dark:text-neutral-300";
export const HINT = "text-sm text-neutral-500 dark:text-neutral-400";

// 尺寸分兩組常數而不是用 cn() 疊：cn 不處理 Tailwind 衝突（px-4 與 px-2.5 同時出現時贏家看 CSS 順序）
const BTN = "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
const MD = "px-4 py-2.5 text-base";
const SM = "px-2.5 py-1.5 text-sm";
const PRIMARY = "text-white shadow-md bg-primary-700 hover:bg-primary-800";
const SECONDARY =
    "border border-neutral-300 dark:border-neutral-600 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700";
/** 按兩次才執行的破壞性動作，上膛後的樣子（紅底＝「再按一次就刪」） */
const ARMED = "border border-red-600 bg-red-600 text-white";

export const PRIMARY_BTN = `${BTN} ${MD} ${PRIMARY}`;
export const SECONDARY_BTN = `${BTN} ${MD} ${SECONDARY}`;
export const ARMED_BTN = `${BTN} ${MD} ${ARMED}`;
export const SMALL_SECONDARY_BTN = `${BTN} ${SM} ${SECONDARY}`;
export const SMALL_ARMED_BTN = `${BTN} ${SM} ${ARMED}`;

/** 班表格子寬 32px，放得下兩個中文字；三個字的代碼縮小成一行，不縮會折成兩行疊到下一列 */
export const LONG_CODE = "text-[10px] whitespace-nowrap";
