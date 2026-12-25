# blog-next

個人部落格與工具整合平台，Next.js 16 + React 19，後端對接 Rust Axum API (`api.kawa.homes`)。

內部架構、慣例、踩過的坑與已知技術債見 [`ARCHITECTURE.md`](ARCHITECTURE.md)；對戰遊戲 WS 協定見 [`../protocol/games-wire.md`](../protocol/games-wire.md)，後台檔案直傳 signaling 見 [`../protocol/transfer-wire.md`](../protocol/transfer-wire.md)。

---

## 功能模組

前台路由加 locale prefix（`zh-TW` / `ja` / `en`），`/` 自動 redirect 至 `/{defaultLocale}`。

| 路由 | 說明 |
|------|------|
| `/{locale}` | 首頁，功能卡片（顯示與排序由後端 `home_features` 控制） |
| `/{locale}/blogs` | 文章列表（標籤篩選、關鍵字搜尋、排序、分頁） |
| `/{locale}/blogs/[id]` | 文章內容（Markdown 渲染 + TOC + 留言）；有該語系翻譯就顯示翻譯，沒有顯示原文並提示 |
| `/{locale}/blogs/author/[name]` | 依作者篩選文章 |
| `/{locale}/tools` | 工具 hub（清單來源 `libs/site-nav.ts` 的 `TOOLS`） |
| `/{locale}/tools/timers` | 計時工具四合一：整點報時（Web Speech API TTS）／久坐提醒（坐／動自動循環，音效 + 語音 + 系統通知）／倒數計時／鬧鐘，四張卡同頁並存可同時跑（舊網址 `/tools/{countdown,alarm,hourly-chime}` 已 301 到此） |
| `/{locale}/tools/convert-text` | 文字繁簡轉換（後端 `zhconv`） |
| `/{locale}/tools/new-password` | 密碼產生工具 |
| `/{locale}/tools/roster` | 醫院三班輪班排班（純前端）：自訂班別與平日／假日最少人數、預假與固定班鎖定、假別（特休／病假，不扣應休）、鎖住前幾天重排後半月、跨月接班檢查、可上班別、應休天數、不可接的班、自動排班（純前端）、問題清單、A4 列印、備份檔匯出／匯入、分享連結 |
| `/{locale}/tools/roster/view` | 分享連結打開的唯讀班表（資料全在網址 `#` 後面，伺服器收不到；noindex） |
| `/{locale}/tools/fgo` | FGO 周回規劃器（台服）：組隊、逐回合排技能與寶具，算傷害、擊殺機率與 NP 回收；支援場地條件與場地變化、我方換人（Order Change）、後排遞補與觸發型效果；可從台服關卡匯入敵人，也能用日服資料預覽台服未來活動、選台服未實裝的從者／禮裝；常用隊伍存在瀏覽器、可產生分享連結（狀態壓縮進網址 hash）；資料由瀏覽器直接向 Atlas Academy 抓（IndexedDB 快取），後端不參與；設定存 localStorage。架構見 `ARCHITECTURE.md`「FGO 周回規劃器」 |
| `/{locale}/games` | 遊戲 hub（清單來源 `libs/site-nav.ts` 的 `GAMES`） |
| `/{locale}/games/chess` | 線上象棋，即時連線對戰（大廳開桌 / 快速配對，server 權威裁判） |
| `/{locale}/games/western-chess` | 線上西洋棋，即時連線對戰（易位／過路兵／升變，共用大廳框架） |
| `/{locale}/games/gomoku` | 線上五子棋，即時連線對戰（共用大廳框架） |
| `/{locale}/games/go` | 線上圍棋（19 路，貼目 7.5，雙虛手終局），共用大廳框架 |
| `/{locale}/games/banqi` | 線上暗棋（翻棋），即時連線對戰（共用大廳框架） |
| `/{locale}/games/avalon` | 線上阿瓦隆，5–10 人社交推理（私有角色／投票／任務／刺殺／房內聊天） |
| `/{locale}/games/farm` | 農場經營，2–4 人 worker-placement（完全資訊，每動作後整盤廣播） |
| `/{locale}/games/colony` | 荒原拓荒，單人掛機殖民地（純前端引擎、離線推算、存檔在瀏覽器 localStorage） |
| `/{locale}/games/sudoku` | 數獨，單人（純前端）：四種難度、每日一題、筆記、提示、最佳時間與連續天數；進度存 localStorage |
| `/{locale}/vocab` · `/{locale}/vocab-ja` | 單字闖關（英文 / 日文）：生存／限時／限時生存／錯題複習／每日挑戰（可分享成績），選擇與拼字題、日文讀音題、英文反向題，道具與快答加成，排行榜 |
| `/{locale}/dashboard` | 個人儀表板（需登入） |
| `/{locale}/dashboard/notifications` | 通知列表（需登入） |
| `/{locale}/food-log` | 飲食紀錄，吃過的品項一鍵帶入、時間軸、今日 / 本週 / 本月花費（需登入） |
| `/{locale}/food-log/stats` | 飲食統計：每日 / 每月花費圖、本月至今 vs 上月同期、店家 / 品項排行（需登入） |
| `/{locale}/profile` | 個人資料（需登入） |
| `/{locale}/changelog` | 更新紀錄，直接讀 GitHub commits（來源 repo 由 `GITHUB_REPO` 決定，設成空字串＝關閉此頁） |
| `/{locale}/about` | 關於頁面 |
| `/{locale}/contact` | 聯絡表單 |
| `/{locale}/login` | OAuth 登入（Google；GitHub / LINE 前端仍標「規劃中」，後端已支援） |
| `/admin/*` | 後台管理（需登入，無 locale prefix）：文章／文章留言、圖片、會員、角色、使用者、WS、檔案直傳（手機 ↔ PC，WebRTC）、對局總覽、Torrents（含 sukebei 搜尋一鍵加入）、單字題庫、標案、留言、日誌／稽核日誌／系統指標、到訪統計、passkey、改密碼、設定、平台設定 |

---

## 技術棧

- **框架**：Next.js 16 (App Router, Turbopack)
- **UI**：React 19 + Tailwind CSS + lucide-react；主題系統 runtime 切換（7 套主題 + auto 每日輪播，admin 設定全站生效，CSS variables）
- **i18n**：next-intl v4，支援 zh-TW / ja / en
- **Markdown**：react-markdown + remark-gfm（rehype-highlight 程式碼高亮、rehype-slug 標題錨點 + 自動目錄 TOC）
- **圖片**：next/image（自動 WebP 轉換、lazy loading、縮圖）；公開網域 `media.kawa.homes`（nginx 直出 VPS 上的 `/srv/kawa/uploads`），`remotePatterns` 只放行這一個 host
- **認證**：JWT（`jose`），`proxy.ts`（Next 16 起 middleware 改名）保護 `/admin/*` 與 `/{locale}/dashboard|profile|food-log`（`proxy.ts` 的 `memberPaths`；各功能的設定子頁由所屬 prefix 涵蓋，沒有獨立的 `/{locale}/settings`）
- **後端 API**：`https://api.kawa.homes`（Rust Axum；舊名 `axum.kawa.homes` 仍為有效 alias）
- **WebSocket**：`wss://api.kawa.homes`
- **部署**：Docker multi-stage build，standalone output

---

## 專案結構

```
app/
  [locale]/   # 前台（zh-TW / ja / en）
  admin/      # 後台（無 locale prefix）
  api/        # Route Handlers
  auth/       # OAuth callback
components/   # 共用 UI 元件
i18n/         # next-intl 設定（routing / request / navigation）
messages/     # 翻譯字串（zh-TW.json / ja.json / en.json）
api/          # 一個資源一組：<資源>.ts 資料存取層（server-only，經 libs/backend.ts 打後端）＋ <資源>.actions.ts（client 要呼叫的 Server Action）
actions/      # 跨 route 共用的 Server Actions（單一 route 用的 colocate 在該 route）
types/        # 後端 API 共用型別（generated/ 由後端 ts-rs 產生，不要手改）
hooks/        # React custom hooks
libs/         # 工具函式庫
public/       # 靜態資源
scripts/      # check-conventions.sh（慣例檢查）、smoke-test.sh（CI 冒煙測試）
e2e/          # Playwright E2E（只在本機跑，pnpm e2e）；e2e/shots/ 是部落格截圖（pnpm shots）
proxy.ts      # 路由保護（Next 16 起 middleware 改名），見「技術棧」的認證一項
```

---

## 本地開發

```bash
pnpm install
pnpm dev          # http://localhost:3000，跑 rust-frontend 的開發伺服器（要有 cargo）；舊的 Next.js 用 pnpm dev:next
pnpm lint         # ESLint（flat config）
pnpm test         # vitest（純邏輯模組的單元測試）
pnpm e2e          # Playwright E2E（只在本機跑；自起 PG/Valkey/後端（版本同 production），需 Docker + cargo，第一次先跑 e2e/install-browser.sh）
pnpm shots <名稱> # 部落格截圖（e2e/shots/<名稱>.shots.ts → ../docs/blog-drafts/<名稱>/）（預設拍本機；SHOTS_BASE_URL=https://kawa.homes 是備用）
```

> 套件管理用 pnpm（版本由 `package.json` 的 `packageManager` 釘住，`corepack enable` 即自動取用）。

需設定 `.env.local`：

```env
API_URL=https://api.kawa.homes
WS_URL=wss://api.kawa.homes
JWT_SECRET=...
# 選填：瀏覽器直接打的連結用（torrent 下載），沒設 fallback API_URL
API_PUBLIC_URL=https://api.kawa.homes
# 選填：/changelog 的來源 repo，沒設 fallback 本 repo，空字串 = 關閉該頁
GITHUB_REPO=kawagami/api-server-axum
```

完整清單見 `.env.example`。

---

## 部署

> 2026-12-25 起 production 改跑 `rust-frontend/`（見該目錄 README），**本目錄的 Dockerfile 與 `scripts/smoke-test.sh` 已不在 CI 使用**，只留作退回用；以下是退回後的流程。

push `master` 即自動部署：GitHub Actions 的 test（`tsc --noEmit` + `pnpm lint` + `scripts/check-conventions.sh` + `pnpm test`）與 build →冒煙測試（起 container 跑 `scripts/smoke-test.sh`：首頁 200、`/_next/image` 真的有縮圖，沒過不 push）→ push image（`kawagami77/my-next-blog`，`:latest` + `:<commit sha>` 供回滾）**並行**，兩者都過才 SSH 進 VPS pull + 重啟（monorepo 根 `.github/workflows/frontend.yml`）。**test 沒過不會部署，但 image 仍會被推上 Docker Hub。**

- image 不含任何 env/secrets，設定由 VPS `/srv/kawa/env/` 的 env 檔經 compose `env_file` 於 runtime 注入（見 `deploy/`）
- multi-stage build（deps → builder → Node Alpine runner，non-root、standalone output）
- 本機驗證 image：`docker build -t blog-next . && docker run --env-file .env.local -p 3000:3000 blog-next`
