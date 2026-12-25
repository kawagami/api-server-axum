# rust-frontend

用 Rust 取代 `frontend/` 的 Next.js 伺服器：公開頁、部落格、會員頁、後台全部由這一支程式送出，執行時不需要 Node。
2026-12-25 起 production 跑的就是這支（image `kawagami77/rust-frontend`）。本地開發也是它；Next.js 只留作退回用。

React 元件沒有重寫，直接用 `frontend/` 裡的原始碼，所以 `frontend/app`、`components`、`api`、`messages` 仍是唯一來源，改那邊兩版一起變。

## 運作方式

| 頁面 | 打開網址時的 HTML | 之後 |
|---|---|---|
| 部落格（列表、作者、文章） | Rust 即時產生（`src/page.rs`、`src/markdown.rs`） | React 接手搜尋、標籤、留言、燈箱 |
| 其他公開頁 | 打包時預先產生的三語 HTML，Rust 依登入狀態與功能開關決定給不給 | React 接手整頁 |
| 會員頁、`/changelog` | 同上，但內容只有骨架 | React 抓資料 |
| 後台 | 空殼 | React 抓資料 |

- 站內換頁都在瀏覽器完成，不重新載入。
- React 是整塊換掉伺服器給的 HTML（不是 hydrate）。訪客在那之前打的字由 `web/early-input.ts` 還回去。
- 這一頁要用的檔案由 `src/shell.rs` 的 `Bundle` 從打包清單算好，一次寫在 `<head>`；少了它，慢網路要多等好幾趟才能操作。
- 分頁開著時網站更新過，舊檔名會 404：換頁時改成整頁重新載入（`web/shims/navigation.tsx` 的 `isOutdated`）。
- 資料一律走同源的 `/api/backend/*`，由 Rust 補上登入 token 轉給 backend。**token 只在 httpOnly cookie，不會到瀏覽器程式手上**；可轉送的路徑是白名單（`src/admin.rs` 的 `ADMIN_PATHS` 與 `who`），backend 新增後台端點時要加進去。
- 沒有 `JWT_SECRET`：會員 token 只讀內容決定畫面，真假由 backend 驗。

## 目錄

- `src/`：`main.rs` 路由；`admin.rs` 後台登入與轉送；`member.rs` 會員登入與續期；`pages.rs` 公開頁、轉址、404、sitemap；`blogs.rs` 部落格路由；`shell.rs` HTML 外殼與 CSP；`image.rs` 縮圖
- `web/`：瀏覽器程式的進入點。`shims/` 是 Next.js 專屬功能的替代品，在 `vite.config.mjs` 對應；`prerender.tsx` 打包時產生 HTML
- `static/web/`：打包產物（不進版控），`cargo build` 時嵌進執行檔

`page.tsx` 新增、改名會自動納入路由，不用登記。部落格例外：`src/page.rs` 是照 `frontend/components/blogs/` 另寫的，改一邊要看另一邊。

## 開發

`cd ../frontend && pnpm dev`（就是這裡的 `./dev.sh`）→ http://localhost:3000。backend 網址讀 `frontend/.env.local`。

| 改了 | 結果 |
|---|---|
| 元件、樣式 | 立刻更新，欄位裡打到一半的字還在 |
| `page.tsx`、`layout.tsx`、`web/main.tsx` | 整頁重載 |
| 新增、刪除頁面 | 自動加進路由 |
| `src/`、`frontend/messages/` | 重編 Rust 再重載，約 1～5 秒；編譯失敗時舊的照跑 |

`/assets/` 由 Vite 即時編譯，其餘請求都轉給本機的 Rust 程式（埠 8091），所以登入、轉址、API 轉送都是正式站那一套（`web/dev.mjs`）。
剛開頁那一瞬間的 HTML 與 `<head>` 是上次 `build-web.sh` 的內容，React 接手後才是最新的；要檢查 SEO 標籤得重新打包。

## 執行正式版

```bash
./build-web.sh                                       # 先在 frontend/ 裝好套件；改了 frontend/ 或 web/ 就要重跑
API_URL=https://api.kawa.homes cargo run --release   # http://127.0.0.1:8090
cargo test                                           # 要先打包過
cd ../frontend && E2E_RUST=1 pnpm e2e                # 整套 E2E 改測這一版，不起 Next.js
```

| 環境變數 | 預設 | 說明 |
|---|---|---|
| `API_URL` | `http://127.0.0.1:3000` | backend |
| `API_PUBLIC_URL` | 同 `API_URL` | 瀏覽器直接連的 backend 網址（後台影片播放） |
| `WS_URL` | 空 | WebSocket 網址 |
| `GITHUB_REPO` | 本 repo | `/changelog` 的來源，設成空字串就關掉這頁 |
| `NOINDEX` | 空 | 設 `1` 不讓搜尋引擎收錄（試驗站用） |
| `LISTEN` | `127.0.0.1:8090` | 監聽位址（image 內是 `0.0.0.0:3000`） |

## 與 Next.js 版不同的地方

- 關掉 JavaScript 時不能登入後台，會員頁與 `/changelog` 看不到內容；部落格照樣能看、能搜尋、能翻頁。
- 找不到的後台網址回真的 404（Next.js 版回 200）。
- 縮圖由 `/image/{寬}/{路徑}` 產生，只收 `media.kawa.homes` 的圖；做不出來就轉去原圖。

## 取捨

- 程式碼上色自己寫（`src/highlight.rs`）：`syntect` 載入語法後常駐多 33 MB。

## 部署

push 到 master 就由 `.github/workflows/rust-frontend.yml` 部署，`frontend/**` 有改動也會。image 的 context 是 repo 根目錄，因為要用 `frontend/` 的原始碼；推 image 前先跑 `scripts/smoke-test.sh`。

**退回 Next.js 版**：還原把 `deploy/docker-compose.yml` 的 image 換成 `kawagami77/rust-frontend` 的那個 commit 再 push，compose 會拉回 `kawagami77/my-next-blog:latest`（2026-12-25 最後一版）。
