import { defineConfig } from "@playwright/test";

// 由 e2e/run.sh 驅動（它負責起 PG / Redis / 後端 / web-server 並設好 E2E_* 環境變數），不要直接 `playwright test`。
// run.sh 分兩批跑：`pages`（smoke，只看頁面不改資料，可以同時跑）跑完才跑 `flows`（其餘）。沒指定就是全部，給 --list 用
const part = process.env.E2E_PART;
const PAGES = "**/smoke.e2e.ts";

export default defineConfig({
    testDir: ".",
    // 不用 *.spec.ts / *.test.ts：那是 vitest 的預設 include，會被 `pnpm test` 撿去跑
    testMatch: part === "pages" ? PAGES : "**/*.e2e.ts",
    testIgnore: part === "flows" ? PAGES : [],
    // 每次開跑會清空自己的輸出資料夾，兩批要分開放，前一批的 trace 才留得住
    outputDir: `.artifacts/test-results/${part ?? "all"}`,
    // flows 共用同一個資料庫，而且會暫時拔權限、撤銷 session，平行跑會互相踩
    workers: part === "pages" ? 4 : 1,
    fullyParallel: part === "pages",
    forbidOnly: true,
    timeout: 60_000,
    expect: { timeout: 8_000 },
    reporter: [["list"], ["html", { outputFolder: `.artifacts/report/${part ?? "all"}`, open: "never" }]],
    use: {
        baseURL: process.env.E2E_BASE_URL,
        locale: "zh-TW",
        timezoneId: "Asia/Taipei",
        // 失敗時留 trace：`pnpm exec playwright show-trace e2e/.artifacts/test-results/{pages,flows}/.../trace.zip`
        // （trace 的 DOM 快照在你自己的瀏覽器渲染，headless 環境沒中文字型也看得到字）
        trace: "retain-on-failure",
    },
});
