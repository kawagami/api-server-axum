# Rust Axum API Server

Rust + Axum 網頁 API 伺服器，部署於 `https://api.kawa.homes`（舊名 `axum.kawa.homes` 仍為有效 alias）。

內部架構、不變式、踩過的坑與已知技術債見 [`ARCHITECTURE.md`](ARCHITECTURE.md)。

## 功能

- JWT 驗證（admin 登入 / 登出 / token refresh / Redis session）
- OAuth 登入（Google / GitHub / LINE）+ member token refresh
- WebSocket 即時推送（每條連線一個送出佇列 + 單一 writer task，廣播直接迭代連線 map）
- 部落格 CRUD + 文章留言、標籤、英 / 日文翻譯（沒翻譯的語系回原文）、隱藏文章（公開端點視同不存在）
- Admin passkey 登入（WebAuthn，密碼登入的可選升級）
- Runtime 設定管理（admin 頁面熱更新，不需重啟）
- instance 功能開關（`enabled_features`，關閉的功能連路由都回 404）
- 圖片上傳 / 管理（本機儲存）
- Torrent 下載（磁力連結 → 內嵌 librqbit session 下載 → 短效簽名連結取檔，併發上限 / 容量配額 / 完成 email 通知）
- 使用者 / 角色 / 權限管理
- 單字闖關（member 生存模式，英文 / 日文，每日挑戰，週期排行榜）
- 政府採購網標案追蹤（依關鍵字每日抓取，新公告 email 通知）
- 站內留言板
- 觀測（應用日誌落地 `logs` 表、每分鐘系統指標 `system_metrics`、各容器用量 `container_metrics`、操作稽核 `admin_audit_logs`）
- 每日不重複到訪統計（WS 握手採集、排除自報身分的爬蟲、Redis HyperLogLog 計數、每日落地 `daily_visitor_stats`）
- 排程 job（cron）
- 線上對戰遊戲（象棋 / 五子棋 / 暗棋 / 西洋棋 / 圍棋 / 阿瓦隆 / 農場經營，server-authoritative，匿名，大廳自選桌 + 快速配對，複用 `/ws`；泛型框架 + Fischer 計時；阿瓦隆＝N 人社交推理、農場經營＝N 人 worker-placement）

## API 路由

| 前綴 | 說明 |
|------|------|
| `/admin/auth` | admin 登入、me、token refresh、改密碼（`POST /change_password`）、passkey 註冊 / 登入 / 管理 |
| `/admin/users` | 使用者管理 |
| `/admin/roles` | 角色管理 |
| `/admin/permissions` | 權限清單 |
| `/admin/settings` | Runtime 設定（讀取 / 更新） |
| `/admin/audit_logs` | 操作稽核紀錄 |
| `/admin/logs` | 應用日誌查詢（列表 + 單一 request 完整軌跡，需 `log:read`） |
| `/admin/metrics` | 系統指標時間序列（需 `metric:read`，`?hours=` clamp 1–168） |
| `/admin/metrics/containers` | 各容器用量時間序列（權限與參數同上） |
| `/admin/members` | 會員管理（列表 / 單一，需 `member:read`） |
| `/admin/ws` | 線上連線清單（`GET /connections`）、點對點訊息（`POST /messages`）、一次性 WS 連線票（`POST /ticket`），皆需 `ws:read` |
| `/admin/blogs` | 部落格列表（分頁 + `?tag=&q=&sort=`）/ 單篇 / 修改 / 刪除；隱藏與重新公開（`PUT /{id}/visibility`，body `{ hidden }`）；標籤：各標籤篇數含隱藏文章（`GET /tag-counts`）、新增（`POST /tags`，需 `blog:update`）、改代號與各語系名稱（`PUT /tags/{slug}`）、合併（`POST /tags/{slug}/merge`）、刪除（`DELETE /tags/{slug}`），後三支僅 super_admin，合併與刪除回 `{ affected }` |
| `/admin/images` | 圖片上傳 / 刪除 / 清單 / 張數與容量（`/summary`） |
| `/admin/torrents` | torrent 下載任務（新增 / 列表 / 單筆 / 刪除 / 重設 pending）、容量統計（`GET /storage`）、簽名下載連結、代查 sukebei 搜尋；取檔 `GET /{id}/files/{file_index}` 只驗短效簽名 token、不掛 JWT |
| `/admin/games` | 即時對局總覽（各遊戲等待 / 進行中桌數、在玩人數、排隊、大廳） |
| `/admin/stats` | 儀表板各項數量（`GET /overview`：文章 / 文章留言 / 訪客留言 / 會員 / 線上連線，每欄依呼叫者權限與功能開關各自帶不帶）、每日不重複到訪統計（`GET /visitors`：today 即時 PFCOUNT + 近 N 天去重 + 歷史） |
| `/admin/gov_tenders` | 政府採購網標案列表 / 類型清單（需 `gov_tender:read`） |
| `/admin/vocab` | 單字題庫管理（列表 / 修改單字，需 `vocab:read` / `vocab:update`） |
| `/admin/messages` | 站內留言管理 |
| `/admin/blog_comments` | 文章留言管理 |
| `/oauth` | member OAuth 登入（Google / GitHub / LINE）、token refresh |
| `/member/me` | member 自己的資料（需 Bearer token） |
| `/member/food_log` | member 飲食紀錄：品項 CRUD、時間軸（`GET /days?from=&to=`，依日依餐別分組含當日合計與備註）、當日備註（`PUT /days/{date}`）、一鍵帶入選項（`GET /suggestions`）、今日 / 本週 / 本月花費（`GET /summary`）、統計（`GET /stats?days=`：近 30 天每日 / 近 12 月花費、本月至今 vs 上月同期、區間總覽與店家 / 品項排行）（需 Bearer token） |
| `/member/vocab` | 單字闖關開局 / 答題 / 提早結束（`POST /runs/{id}/finish`）/ 道具（`POST /runs/{id}/assist`）/ 每日挑戰榜（`GET /daily`）/ 個人統計 / 錯題清單（`GET /mistakes`）/ 週期排行榜（en / ja） |
| `/settings/public` | 公開設定（白名單，如 `site_theme`，無認證） |
| `/blogs` | 部落格查詢（列表 / 標籤代號與各語系名稱（`GET /tags`）/ 標籤計數（`GET /tags/counts` 回 `{ total, tags }`，依篇數排，可選 `?author=` 只算該作者）/ 單篇 / 單篇留言，公開；列表與單篇吃 `?locale=` 回該語系翻譯，沒有就回原文；留言提交 `POST /{id}/comments` 不需登入（per-IP rate limit，帶 member token 則綁定會員）；列表、單篇、兩支 tags 帶 `Cache-Control: s-maxage=60`，`?q=` 關鍵字上限 100 字） |
| `/messages` | 站內留言 |
| `/ws` | WebSocket 連線（admin 身分帶 `?ticket=`，票由 `POST /admin/ws/ticket` 換發）、對戰遊戲配對/對戰（象棋/五子棋/暗棋/西洋棋/圍棋/阿瓦隆/農場經營）、後台檔案直傳 WebRTC signaling（`transfer_*`，協定見 `protocol/transfer-wire.md`） |
| `/uploads/*` | 本機靜態檔案（**生產打不到**：`media.kawa.homes` 由 nginx 直出磁碟，api vhost 的 `/uploads/` 已 301 過去；這條留給本機開發） |
| `/tools` | 繁簡轉換（`POST /convert_text`） |
| `/health` | 存活探針，回 `200 {"status":"ok"}`（無認證、不查 DB / Redis，給外部 uptime 監控用） |

分頁端點統一 `?page=1&per_page=N`（per_page 上限 200）；POST 建立資源回 `201`，更新／刪除無內容回 `204`。

關鍵字搜尋（`/blogs?q=`、`/admin/blogs?q=`，比對內文與標籤名稱）上限 **100 字元**（非 bytes），超過回 `422`。這個上限只是「別讓無界輸入走進 SQL 與 log」，**不是效能防線** —— 2026-08-27 實測長 pattern 並不比短的貴。

搜尋真正的成本在「命中大量文章的常見詞」：`count` 那一半無法靠 LIMIT 提早結束，一個請求 ≈ 60ms PG CPU。三層分工：

| 層 | 管什麼 |
|---|---|
| nginx `search` limit_req zone（帶 `?q=` 才計數，20r/m；api 與前端兩個 vhost 都掛） | 擋量，**主要防線** |
| `blog_contents.markdown` 的 pg_trgm GIN 索引 | 正常搜尋的速度（選擇性高的詞 2.3ms→0.13ms；三字以下與「全中」的詞吃不到） |
| `MAX_SEARCH_LEN` | 輸入有界 |

根路徑 `/` 沒有路由，打了回 `404` —— 這是正常的，要探測服務是否活著請打 `/health`。
所有 404（含未知路徑、功能開關關閉）與其他錯誤共用同一個 JSON 形狀
`{ code, message, details?, request_id }`，`request_id` 同時在 `x-request-id` header,回報問題時可據此撈 log。

## 排程 Job

| Job | 週期 | 說明 |
|-----|------|------|
| `CleanupUnusedImages` | 每小時 | 清除 status=unused 滿 7 天且沒有文章引用的圖片 |
| `CleanupExpiredTorrents` | 每小時 :30 | 清除逾期 torrent（DB + 磁碟） |
| `CollectSystemMetrics` | 每分鐘 | 採一筆系統指標寫入 `system_metrics` |
| `CleanupObservability` | 每日 UTC 16:20 | 清理逾期的 `logs`（14 天）/ `system_metrics`、`container_metrics`（90 天）/ `admin_audit_logs`（180 天） |
| `AggregateVisitors` | 每日 UTC 16:05（台北 00:05） | 落地前一台北日不重複到訪 PFCOUNT → `daily_visitor_stats` |
| `FetchGovTenders` | 每日 UTC 23:00（台北 07:00） | 依 `gov_tender_keywords` 抓政府採購網標案，新公告寄 email 通知 |

共 6 支，權威清單在 `src/structs/jobs.rs` 的 `AppJob::ALL`（`scheduler.rs` 從那裡迭代）。

## 技術棧

- `axum 0.8` — router、multipart、WebSocket
- `sqlx 0.8` — async PostgreSQL + 自動 migration
- `bb8` + `bb8-redis` — Redis 連線池
- `tokio-cron-scheduler` — cron job
- `jsonwebtoken 12` — JWT（`default-features = false` + `aws_lc_rs` backend，只簽驗 HS256）
- `reqwest 0.12` — 對外 HTTP 請求
- `tower-http 0.7` — CORS、timeout、trace、body limit（全站 10 MB；JSON 另有 axum 預設 2 MB，圖片上傳與文章存檔除外）、catch-panic、靜態檔（`ServeDir` / `ServeFile`，內建 Range）
- `tower` — `ServiceExt::oneshot`（torrent 簽名下載把請求交給 `ServeFile`）
- `bcrypt` — 密碼 hash
- `lettre` — SMTP email 通知
- `regex` — 文章 markdown 解析（圖片 URL、標題、列表摘要）
- `librqbit 9` — 內嵌 BitTorrent session（rustls）
- `quick-xml` — 後台 torrent 搜尋解析 sukebei RSS（與 librqbit-upnp 共用同版本，零新增 crate）
- `image 0.25` + `webp 0.3` — 圖片上傳 decode 驗證 + lossy WebP 轉檔（libwebp）
- `webauthn-rs 0.6`（+ `webauthn-rs-proto`，兩者須同版一起升）— admin passkey 登入；0.6 起純 Rust 密碼學，全依賴樹零 OpenSSL
- `wana_kana 5` — 日文讀音正規化（羅馬字 / 平假名 / 片假名互轉）
- `zhconv 0.4` — 繁簡轉換（`/tools/convert_text`）

## 環境變數

| 變數 | 必填 | 預設值 |
|------|------|--------|
| `DATABASE_URL` | 是 | — |
| `REDIS_URL` | 是 | —（完整 URL，如 `redis://valkey:6379`；可帶密碼 / `rediss://` / db index） |
| `JWT_SECRET` | 是 | —（**至少 32 bytes**，`structs/config.rs::require_jwt_secret` 啟動時 assert，太短直接 panic 不起來；產生：`openssl rand -base64 48`） |
| `APP_HOST` | 否 | `0.0.0.0` |
| `APP_PORT` | 否 | `3000`（**僅限本機直跑**；生產的 3000 被 nginx upstream 與 `API_URL` 寫死，改這個只會 502，故 `kawa.env` 不放這個 key） |
| `UPLOAD_PATH` | 否 | `./uploads` |
| `TORRENT_PATH` | 否 | `./torrents` |
| `TRUST_CF_HEADER` | 否 | `false`（true/1 才信任 CF-Connecting-IP，僅限只經 Cloudflare 的部署） |
| `RUST_LOG` | 否 | 未設時 release build 用 `info,tower_http=warn`、debug build 用全 `debug`（`main.rs::default_log_filter`）。這是 stdout 的 filter，也是 `logs` 表門檻（`app_settings.log_db_level`）的天花板 |
| `REDIS_TEST_REQUIRED` | 否 | —（**測試用**，非 runtime 設定：設了之後 `repositories/redis.rs` 的整合測試連不上 Redis 會 panic 而非靜默跳過；CI 已設） |
| `GOOGLE_CLIENT_SECRET` | 否 | — |
| `GITHUB_CLIENT_SECRET` | 否 | — |
| `LINE_CLIENT_SECRET` | 否 | — |

## 常用指令

```bash
# 本機 build 只為驗證能不能編過；部署用的 image 一律由 CI 推(`:latest` + `:<commit sha>` 是契約,別用本機 build 覆蓋)
docker build --no-cache -t api-server:local .              # Docker build（本機驗證用）
cargo watch -x run                                        # 本機開發熱重載
```

## 在 VPS 環境中給予指定 user 角色(super_admin)的指令

以 `users.name` 定位 —— 那才是登入識別且有 UNIQUE 約束；`email` 自 2026-07-06 起降為選填(可 NULL、不唯一),拿它當條件可能對不到或對到多筆。

```
docker exec -it database psql -U kawa -d kawa -c "INSERT INTO user_roles (user_id, role_id) SELECT u.id, r.id FROM users u, roles r WHERE u.name = 'admin' AND r.name = 'super_admin';"
```
