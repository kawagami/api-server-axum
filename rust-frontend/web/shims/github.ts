import type { ChangelogEntry } from "@/libs/changelog";

/** 頁面存不存在由伺服器決定（沒設 GITHUB_REPO 時回 404），這裡只要一個非空值 */
export async function getChangelogRepo(): Promise<string | null> {
    const { changelogRepo } = await import("@/libs/changelog");
    return changelogRepo();
}

/** 由 Rust 伺服器抓 GitHub 並快取一小時（src/changelog.rs），失敗回空清單 */
export async function getChangelog(): Promise<ChangelogEntry[]> {
    if (import.meta.env.SSR) throw new Error("預先產生 HTML 時沒有資料");
    const res = await fetch("/api/changelog");
    return res.ok ? res.json() : [];
}
