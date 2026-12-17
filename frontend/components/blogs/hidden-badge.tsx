/** 後台標示「這篇前台看不到」。清單與編輯頁共用 */
export default function HiddenBadge() {
    return (
        <span className="inline-block align-middle whitespace-nowrap rounded-sm border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 text-[11px] font-medium leading-none text-amber-800 dark:text-amber-300">
            隱藏中
        </span>
    );
}
