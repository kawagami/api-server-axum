# kawa.homes · 個人網站 Monorepo

個人網站的全端 monorepo:**Rust / Axum 後端** + **React 前端**(由 Rust 伺服器送出) + **部署編排**(docker-compose / nginx / certbot),合併於單一 repo。

線上站台:[kawa.homes](https://kawa.homes)(API:`api.kawa.homes`)

---

## 專案結構

```
.
├── backend/            # Rust / Axum API 伺服器
├── web-ui/             # 前台 + 後台的 React 原始碼
├── web-server/         # production 的前端伺服器(Rust);把 web-ui/ 的 React 打包進單一執行檔
├── deploy/             # VPS 部署編排(compose / nginx / certbot / B2 異地備份),詳見 deploy/README.md
├── protocol/           # 跨前後端協定文件(games-wire.md:對戰遊戲 WS 協定、transfer-wire.md:檔案直傳 signaling,皆為權威)
├── scripts/            # 維運 / 資料匯入腳本(kawa-logs 查 production log、kawa-post 發部落格文章(含翻譯、隱藏草稿)、單字題庫匯入)
└── .github/
    ├── dependabot.yml  # cargo / npm / actions / docker 基底 image / compose 第三方 image 依賴更新 PR
    └── workflows/
        ├── backend.yml   # 後端 CI:paths 過濾 backend/**、context ./backend
        ├── web-ui.yml    # 前端原始碼檢查(tsc / lint / 單元測試),由 web-server.yml 呼叫
        ├── web-server.yml # 前端 CI:paths 過濾 web-server/** 與 web-ui/**、context 為 repo 根目錄
        ├── deploy.yml    # 編排 CI:paths 過濾 deploy/**,PR 驗 nginx -t;push 驗證後 rsync 到 VPS 並套用
        └── _deploy.yml   # 三條共用的 VPS 部署(workflow_call):驗證 / pull / up -d / 冒煙檢查
```

各子專案的細節見各自目錄下的 `README.md` 與 `ARCHITECTURE.md`(架構 / 不變式 / 技術債);本 README 只講整體與整合。

## 技術棧

| | 後端 `backend/` | 前端 `web-ui/` |
|---|---|---|
| 語言 / 框架 | Rust 2021 · Axum 0.8 · Tokio | React 19 · Rust / Axum 伺服器(`web-server/`)· Vite |
| 資料 | PostgreSQL 18(sqlx)· Redis/Valkey(bb8) | — |
| 其他 | JWT 認證 · passkey(webauthn-rs)· tokio-cron 排程 · WebSocket · librqbit · 圖片轉 WebP(image + libwebp)· 寄信(lettre) | Tailwind CSS v4 · use-intl(zh-TW/ja/en)· passkey(@simplewebauthn) |
| 套件管理 | cargo | pnpm |

## 主要功能

- **部落格**:文章 CRUD、標籤、Markdown 閱讀頁 + TOC、文章留言、作者頁、英 / 日文翻譯(沒有翻譯的語系顯示原文)、隱藏文章(前台與公開 API 視同不存在,後台照常編輯)
- **後台管理**:RBAC 權限(user/role/permission)、passkey 登入(WebAuthn)、稽核紀錄、站台設定熱更新、主題切換、平台設定頁(`platform:read`,instance 功能開關)
- **會員系統**:OAuth 登入(Google / GitHub / LINE)、單字闖關、飲食紀錄(`/{locale}/food-log`,依日依餐別記錄、花費統計;`/{locale}/food-log/stats` 趨勢圖與店家 / 品項排行)、即時通知(`/{locale}/dashboard/notifications`,走 WebSocket)
- **單字闖關**:英文 / 日文生存模式、學習進度、週期排行榜
- **對戰遊戲平台**(WebSocket):象棋、五子棋、暗棋、西洋棋、圍棋、阿瓦隆、農場經營
- **單人遊戲**(純前端,存檔在瀏覽器):荒原拓荒、荒原守夜(3D 動作守城,限電腦)、薪水小偷(60 秒反應小遊戲,結果圖與同一天的挑戰連結)、數獨(四種難度 + 每日一題)
- **觀測**:應用日誌、系統指標與各容器用量時間序列、操作稽核、不重複到訪統計(後台 `/admin/logs`、`/admin/metrics`、`/admin/audit_logs`、`/admin/stats`)
- **工具**:排班(醫院三班輪班,純前端模擬退火求解,含特休／病假與月中重排,資料只存瀏覽器,可用網址分享唯讀班表)、FGO 周回規劃器(台服資料,瀏覽器直連 Atlas Academy,純前端)、計時四合一、文字繁簡轉換、密碼產生、聯絡表單(訪客留言給站長,僅後台可見)
- **後台工具**:Torrent 下載(含搜尋一鍵加入、線上播放)、政府採購網標案追蹤、檔案直傳(手機 ↔ PC,WebRTC 直連不經伺服器,協定見 `protocol/transfer-wire.md`)
- **圖片**:上傳即轉 WebP,由 `media.kawa.homes` 靜態提供;後台可管理
- **Email 通知**:torrent 下載完成、標案新公告
- **更新紀錄**:`/{locale}/changelog` 直接讀 GitHub commits(不經後端)

## 三個部分如何串接

整合邊界是 **Docker Hub image + HTTP/WS API**,不是直接 import 原始碼:

```
backend/  ──CI build──▶ kawagami77/api-server:latest ───┐
web-ui/ + web-server/ ──▶ kawagami77/web-server:latest ─┤
                                                         ▼
deploy/ ──CI rsync──▶ VPS ~/kawa-deploy(compose + nginx + certbot)
                      VPS /srv/kawa(秘密值 env + uploads/torrents/dbdata,不進 git)
```

1. **Docker 映像**:前後端各自 build image 推到 Docker Hub;image 名稱是契約,改名要同步 `deploy/docker-compose.yml`。
2. **HTTP / WebSocket**:前端用 `API_URL` / `WS_URL` 環境變數連後端,URL 不寫死。
3. **編排**:`deploy/` 的 compose + nginx vhost(`kawa.homes` → web-server、`api.kawa.homes` → backend(舊名 `axum.kawa.homes` 保留為 alias,其 `/uploads/` 一律 301 到 media)、`media.kawa.homes` → 上傳圖片靜態檔,nginx 直出 `/srv/kawa/uploads`)。秘密值只存在 VPS `/srv/kawa/env/kawa.env`(容器唯一的 env 檔,database / backend / web-server 共用,`JWT_SECRET` 只出現一次;同目錄另有 certbot 用的 `cloudflare.ini` 與主機層備份用的 `backup.env`)。

## 本地開發

前後端可獨立啟動;前端靠 `API_URL` / `WS_URL` 指向本地或遠端後端(拼給瀏覽器直接打的連結另用 `API_PUBLIC_URL`,未設時 fallback `API_URL`,本地可省略)。

**前置需求**

- Rust 1.100.0(由 `backend/rust-toolchain.toml` 釘住,rustup 進 `backend/` 會自動切換;升版要同步 `backend/Dockerfile` 與 `.github/workflows/backend.yml`,`web-server/` 同樣三處)
- Node 24;pnpm 版本由 `package.json` 的 `packageManager` 釘住,`corepack enable` 即可
- 後端需先有 **PostgreSQL** 與 **Redis/Valkey** 可連(PostgreSQL 連不上會直接 panic;Redis 連不上照樣啟動,但登入、限流等用到它的請求會失敗)
- **migration 於後端啟動時自動執行**(`sqlx::migrate!`),不需手動跑

```bash
# 後端(讀 backend/.env)
cd backend && cargo run

# 前端(讀 web-ui/.env.local;開發伺服器在 web-server/,需要 cargo)
cd web-ui && pnpm install && pnpm dev
```

各自需要的環境變數見 `backend/.env.example` 與 `web-ui/.env.example`。

測試:後端 `cargo test`(Redis 整合測試連 `REDIS_URL`,未設預設 `127.0.0.1:6379`,連不上自動跳過);前端 `pnpm test`(vitest)、`pnpm e2e`(Playwright,自起 PG / Valkey / 後端,需 Docker + cargo)。細節見 `web-ui/README.md`。

## CI / 部署

- **Path-based CI**:改 `backend/**` 只觸發 `backend.yml`、改 `web-ui/**` 或 `web-server/**` 觸發 `web-server.yml`、改 `deploy/**` 只觸發 `deploy.yml`(同步編排設定,不重 build image),互不重複執行。只改 `.md` 不觸發任何一條。改 workflow 檔本身也會觸發該條(改共用的 `_deploy.yml` 只觸發 `deploy.yml`)。
- **PR 只跑驗證**:前後端 PR 只跑 `test`、`deploy.yml` 的 PR 只跑 `nginx -t`(自簽憑證);不推 image、不碰 VPS。Dependabot PR 靠這段驗證。
- 前後端 workflow 拆成 `test`(後端 layering 檢查 + `cargo fmt --check` + clippy + cargo test + 前端型別產物比對、前端 tsc --noEmit + eslint + 慣例檢查腳本 + vitest 單元測試,加上 web-server 的打包 + fmt + clippy + cargo test;Playwright E2E 只在本機跑、不進 CI)、`build`(build → 前端先起 container 跑冒煙測試、沒過不 push → push image)與 `deploy`(SSH VPS)三段。**`build` 刻意不掛 `needs: test`,與 test 並行**(build 是全新 runner、用不到 test 的產物,並行省掉整個 test 的時間);閘門掛在 `deploy: needs: [test, build]` —— **test 不過不會部署,但 image 仍會被推上 Docker Hub**,所以 `:latest` 有可能指向沒過測試的 commit,手動 `docker pull :latest` 前要留意。三條的 `deploy` 共用 `concurrency: vps-deploy`(`queue: max`,全部排隊、不互相取消),**build 並行、部署序列化**,避免同時動 VPS 撞車。
- 三條 workflow 的部署都呼叫 `_deploy.yml`(同一份 SSH 腳本):`deploy.yml` push 時先在 VPS staging 驗 `docker compose config`、拉好 compose 釘版的第三方 image、`nginx -t`→ 都過才 rsync 覆蓋 `~/kawa-deploy` → `docker compose up -d` → reload nginx 並確認新設定真的套用;backend / web-server 則 pull 新 image → `up -d`。最後都在 VPS 上打真實 URL 冒煙檢查,通過才 prune 舊 image。細節見 `deploy/README.md`。
- image 同時推 `:latest`(部署契約)與 `:<commit sha>`(回滾用)。
- **push `master` = 直接上 production**(test 與 build image 並行 → 兩者都過才 SSH VPS → pull + 重啟)。
- **換掉整個服務的 image 時分兩次 push**(2026-12-25 前端從 Next.js 換成 Rust 版的做法):先只讓 CI build、冒煙測試、推新 image;確認能用後,再用一個 commit 換 compose 的 image 名稱並補上 `deploy` job。回退就是還原那個 commit。
- **拆或搬 workflow 時,逐項核對原本擋部署的檢查還在不在 `deploy` 的 `needs` 裡**:分成兩條 workflow 後彼此不會等,一條紅燈擋不住另一條部署。要當門檻就用 `workflow_call` 呼叫(`web-server.yml` 呼叫 `web-ui.yml` 就是為此)。
- 環境變數一律 **runtime 注入**,image 內不烤設定值;秘密值只存在 VPS `/srv/kawa/env/`(範例見 `deploy/env.example/`)。
