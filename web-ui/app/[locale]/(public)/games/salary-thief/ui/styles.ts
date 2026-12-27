/** 跟畫布同一套：粗黑框、奶油底、硬陰影 */
const PRESS = "cursor-pointer border-[#23211f] font-black transition-transform active:translate-y-1 active:shadow-none";
export const BUTTON = `${PRESS} rounded-2xl border-4 bg-[#fff8e7] px-5 py-2 text-lg shadow-[0_5px_0_#000] hover:bg-[#ffeab0]`;
export const MAIN_BUTTON = `${PRESS} rounded-2xl border-4 bg-[#d63a25] px-10 py-3 text-2xl text-white shadow-[0_5px_0_#000] hover:bg-[#c0311e]`;
export const ICON_BUTTON = `${PRESS} absolute top-[max(0.75rem,env(safe-area-inset-top))] grid h-11 w-11 place-items-center rounded-full border-3 bg-[#fff8e7] hover:bg-[#ffeab0]`;
