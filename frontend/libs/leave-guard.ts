/**
 * 站內導頁的「離開前確認」登記處（client-only，模組層級單例）。
 *
 * `beforeunload` 只管重新整理／關分頁，管不到 Next 的 client 端導頁 —— 編輯器寫到一半
 * 點側欄就直接被帶走（新文章的 id 是前端產的，再按「新增文章」是另一個 id，本機草稿等於找不回來）。
 * 連結點擊由 `hooks/useLeaveGuard.ts` 在 window capture 階段攔；不經連結、直接 `router.push`
 * 的地方（快速跳頁的 Enter）要自己先問 `shouldBlockLeave(href)`。
 *
 * 同時只會有一個守門者（目前只有文章編輯器），後登記的蓋掉先登記的。
 */
type Guard = (href: string) => boolean;

let active: Guard | null = null;

/** 登記守門者；回傳解除函式（只解除自己，不會誤刪後來登記的） */
export function setLeaveGuard(guard: Guard): () => void {
    active = guard;
    return () => {
        if (active === guard) active = null;
    };
}

/** 要導去 href 前呼叫：回 true 表示被攔下（守門者會自己接手，例如開確認框），呼叫端不要導頁 */
export function shouldBlockLeave(href: string): boolean {
    return active ? active(href) : false;
}
