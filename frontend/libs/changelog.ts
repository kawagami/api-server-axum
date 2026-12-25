// 更新紀錄（/changelog）的資料形狀。挑哪些 commit、怎麼拆 `feat(games): xxx` 在 rust-frontend/src/changelog.rs
//
// 不用語意色（紅/綠/橘在本站有既定意義），type 一律 primary chip，靠 icon 區分。

/** 頁面底部「看全部」連結用；資料來源由伺服器的 GITHUB_REPO 決定 */
export const CHANGELOG_REPO = "kawagami/api-server-axum";

export type ChangelogType = "feat" | "fix" | "perf" | "refactor" | "security";

export interface ChangelogEntry {
    /** 短 sha（7 碼），顯示與 React key 用 */
    sha: string;
    /** GitHub commit 頁面連結 */
    url: string;
    /** commit 時間，ISO 字串 */
    date: string;
    type: ChangelogType;
    /** `feat(games):` 的 games，沒有 scope 時為 undefined */
    scope?: string;
    subject: string;
    /** `feat!:` / `feat(x)!:` 的破壞性變更標記 */
    breaking: boolean;
}

/** 依日期（當地時區的 YYYY-MM-DD）分組，順序沿用傳入陣列（GitHub 回的是新到舊） */
export function groupByDay(entries: ChangelogEntry[]): { day: string; items: ChangelogEntry[] }[] {
    const groups: { day: string; items: ChangelogEntry[] }[] = [];
    for (const entry of entries) {
        const day = entry.date.slice(0, 10);
        const last = groups[groups.length - 1];
        if (last && last.day === day) last.items.push(entry);
        else groups.push({ day, items: [entry] });
    }
    return groups;
}
