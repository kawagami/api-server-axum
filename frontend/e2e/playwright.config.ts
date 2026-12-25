import { defineConfig } from "@playwright/test";

// 由 e2e/run.sh 驅動（它負責起 PG / Redis / 後端 / rust-frontend 並設好 E2E_* 環境變數），不要直接 `playwright test`。
export default defineConfig({
    testDir: ".",
    // 不用 *.spec.ts / *.test.ts：那是 vitest 的預設 include，會被 `pnpm test` 撿去跑
    testMatch: "**/*.e2e.ts",
    outputDir: ".artifacts/test-results",
    // 各 spec 共用同一個資料庫，而且會暫時拔權限、撤銷 session，平行跑會互相踩
    workers: 1,
    fullyParallel: false,
    forbidOnly: true,
    timeout: 60_000,
    expect: { timeout: 8_000 },
    reporter: [["list"], ["html", { outputFolder: ".artifacts/report", open: "never" }]],
    use: {
        baseURL: process.env.E2E_BASE_URL,
        locale: "zh-TW",
        timezoneId: "Asia/Taipei",
        // 失敗時留 trace：`pnpm exec playwright show-trace e2e/.artifacts/test-results/.../trace.zip`
        // （trace 的 DOM 快照在你自己的瀏覽器渲染，headless 環境沒中文字型也看得到字）
        trace: "retain-on-failure",
    },
});
