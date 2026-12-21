import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// 部落格截圖（e2e/shots.sh 驅動）。檔名 *.shots.ts：`pnpm e2e` 的 testMatch 是 *.e2e.ts，不會撿到這些
export default defineConfig({
    ...base,
    testDir: "./shots",
    testMatch: "**/*.shots.ts",
    outputDir: ".artifacts/shots-results",
    reporter: [["list"]],
    timeout: 120_000,
});
