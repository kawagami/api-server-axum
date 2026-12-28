import type { ChangelogEntry } from "@/libs/changelog";

/** 更新紀錄：由 web-server 抓 GitHub 並快取一小時（src/changelog.rs，挑哪些 commit 也在那裡），抓不到時回舊的那份，連舊的都沒有才是空清單 */
export async function getChangelog(): Promise<ChangelogEntry[]> {
    if (import.meta.env.SSR) throw new Error("預先產生 HTML 時沒有資料");
    const res = await fetch("/api/changelog");
    return res.ok ? res.json() : [];
}
