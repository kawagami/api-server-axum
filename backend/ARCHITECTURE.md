# kawa-web backend — 架構與不變式

kawa-web monorepo 的後端（Rust 2021，async/tokio），生產站台 `https://api.kawa.homes`（舊名 `axum.kawa.homes` 保留為 nginx alias）。

> 功能清單、API 路由總表、排程 job 表、技術棧、環境變數見同目錄 `README.md`。
> **本檔只寫「現在成立的規則」與「為什麼」**：每條規則附一兩句理由，夠讓人判斷能不能改。
> 事件經過、舊寫法、實測過程不寫在這裡 —— 查 `git log -S` / `git blame`，基礎設施事件見 `deploy/INCIDENTS.md`。
> 新增內容照同一個原則：寫規則與理由，不寫日記。

## 架構

```
src/
├── main.rs            # 入口：tracing 初始化、綁定 TCP、優雅關閉
├── routes.rs          # app()：合併 Router、CORS、逾時、request span + access log、catch panic、錯誤形狀正規化、注入 state、啟動 scheduler
├── extract.rs         # 全站 Json / Query / Path extractor（rejection 轉 AppError；clippy.toml 禁用 axum 原生版）
├── batch_writer.rs    # logs 與 admin_audit_logs 共用的批次寫入迴圈
├── state.rs           # AppState(Arc<AppStateInner>)
├── scheduler.rs       # tokio-cron-scheduler；每次觸發檢查功能開關，上一輪未完跳過本輪
├── errors.rs          # AppError 與統一錯誤形狀
├── logging.rs         # tracing 初始化 + DbLogLayer（WARN+ 落 logs 表）
├── games/             # 對戰遊戲：common/（泛型框架）+ 各遊戲純引擎（零 IO，可單測）+ registry.rs
├── middleware/        # auth（JWT）、audit（稽核）、error_shape（layer 錯誤正規化）、request_id（產生或沿用上游 x-request-id → task-local + 回應 header）、rate_limit（Redis，per IP、窗口 60s）
├── jobs/              # 排程觸發點：只管觸發時機、重試、記錄結果，流程一律呼叫 services
├── repositories/      # DB + Redis 查詢（大檔拆成 <name>/mod.rs + 子模組 + pub use）
├── routes/            # handler：抽參數、檢查權限、呼叫 service
├── services/          # 業務邏輯；大的拆成目錄：vocab/、torrents/、ws/
├── storage/           # 儲存抽象（目前只有 LocalStorage）
├── structs/           # request / response / 領域型別（API 回應型別一律住這裡）
└── utils/             # reqwest（對外呼叫唯一出口）、date（台北日）、net（client_ip）、redact、text
migrations/            # sqlx migration，啟動時自動執行
```

### 分層鐵律：`routes / jobs → services → repositories`（CI 強制）

`scripts/check-layering.sh`（CI backend test job 跑）擋四件事：`routes/` 不得碰 `repositories`；`jobs/` 不得碰 `repositories` 或寫 `sqlx`；`repositories/` 不得碰 `services` / `routes`；`structs/` 不得碰三層。

- **為什麼 route / job 不能直呼 repository**：邏輯會就地長在呼叫端。最危險的是擁有者檢查 —— 寫在呼叫端時漏一支不會有任何徵兆，只會多一個讀他人資料的側門。檢查與寫入綁在同一支 service 函式（`delete_image(state, actor, id)` 這種形狀）就漏不掉。job 同理：流程寫在 service，後台要「立即重跑」時直接呼叫同一支。
- **API 回應型別放 `structs/`**，留在 `repositories/` 的話 route 還是得 import 它。
- **service 對外函式怎麼拿依賴**（被 routes / jobs / middleware 呼叫的）：只用一種資源就收那個資源（`&PgPool`…）；用到兩種以上（PG + Redis / HTTP / config / 設定 / storage / 廣播）就收 `&AppState`，在函式開頭自己取。service 內部互呼的 helper 照實際需要拆開傳。理由：呼叫端不必到處拆 `state.get_pool(), state.get_redis_pool(), …`，讀設定這種邏輯也不會漏到 route。

### 新增 route 模組

1. `src/routes/<name>.rs` 定義 `pub fn new(state: AppState) -> Router<AppState>`，在 `routes.rs` 加 `mod` 與 `.nest(...)`
2. 不要在模組內 `.with_state`，state 由 `routes.rs` 統一注入
3. admin 端點用 `super::with_auth(state, router)`；member 端點用 `super::with_member_auth(state, router)`
4. **前綴即身分**：admin 端點一律掛在 `admin.rs` 底下（`/admin/*`）、會員端點在 `/member/*`，其餘是公開端點。同一個模組兼有兩種身分時拆成兩個 `pub fn`（例：`members::new` / `members::member`、`ws::new` / `ws::admin`），不要在同一個前綴混掛不同認證

```rust
pub fn new(state: AppState) -> Router<AppState> {
    let protected = super::with_auth(state, Router::new().route("/protected", get(protected_handler)));
    Router::new().route("/public", get(public_handler)).merge(protected)
}
```

- **member 端點不要直接掛 `auth::authorize_member`**：會跳過 audit 層。唯一例外是 `routes/members.rs::member` 的 `GET /member/me`（member 稽核只記非 GET，掛不掛都不產生紀錄）；要在那個 router 加非 GET 端點時必須先改成 `with_member_auth`。訪客也能用的端點走 `authorize_member_optional`（`routes/vocab.rs`、`routes/blogs.rs` 的留言）。
- 可開關的功能再包一層 `with_feature`，見「instance 功能開關」。

### 新增排程 job

1. `src/jobs/<name>.rs` 定義 `pub async fn run(state: AppState)`，`jobs.rs` 加 `pub mod`
2. `structs/jobs.rs` 的 `AppJob` 加 variant，補 4 個 match arm：`name()` / `feature()`（core job 回 `None`）/ `cron_expression()` / `run()`
3. 加進 `AppJob::ALL`（`scheduler.rs` 從這裡迭代，不要另抄一份清單）
4. 流程寫在 service，job 只呼叫它；要重試就包 `super::run_with_retries`（錯誤以 `{:?}` 記錄，`AppError` 的原因在 source 裡）：

```rust
pub async fn run(state: AppState) {
    super::run_with_retries("my_job", 3, Duration::from_secs(3600), || my_service::do_the_thing(&state)).await;
}
```

## 狀態管理

`AppState` 包 `Arc<AppStateInner>`，**永遠 clone `AppState`，不直接用 `AppStateInner`**（欄位私有，編譯器守著）。

| 欄位 | 要點 |
|------|------|
| `pg_pool` | 最多 20 連線，`acquire_timeout` 3 秒 |
| `redis_pool` | bb8，`connection_timeout` 3 秒（bb8 預設 30 秒：Redis 卡住時每個 `/admin/*`、登入、限流端點都會掛滿 30 秒） |
| `http_client` | reqwest，整體逾時 30 秒、`connect_timeout` 3 秒（見「對外呼叫」） |
| `connections` | WS 連線表，`std::sync::Mutex<HashMap<SocketAddr, TrackedConnection>>`。**鎖不得跨 `.await`**（clippy `await_holding_lock` 守著） |
| `audit_tx` | 稽核批次寫入佇列 |
| `storage` | `Storage` enum |
| `config` | env 設定，啟動時讀一次（`jwt_secret` + OAuth `client_secret`） |
| `settings` | `SettingsStore`：`RwLock<Arc<SettingsSnapshot>>`，見下 |
| `torrents` | `TorrentManager` |
| `games` | `GameRegistry`（重啟＝對局丟失；阿瓦隆例外，見「部署重啟保局」） |
| `cpu_times` | CPU 採樣基準（只有 `system_metrics::record` 用） |

`settings` 的快照含原始 map、解析好的 `enabled_features` 與 `webauthn`。reload 在鎖外建好新快照、寫鎖內只換指標，三者永遠同一版本。`get_settings()` 回唯讀快照（clone 一個 `Arc`）：**一個請求 / 一輪 job 從頭到尾看同一版；不要把 `Settings` 存進長駐結構**。

## 優雅關閉

SIGTERM / Ctrl+C → axum 停收新連線並等 in-flight，同時開始計 `DRAIN_TIMEOUT`（5 秒），先到者勝 → 存阿瓦隆對局（最多 2 秒，見「部署重啟保局」）→ sleep 700ms 讓 log / 稽核 buffer 落地 → 退出（`main.rs` 用 `watch` channel 把訊號同時交給兩邊）。

- **上限是必要的**：串流回應（`/uploads` 的 `ServeDir`、torrent 下載的 `ServeFile`）要等 body 串完才算結束，沒有上限就等到 docker SIGKILL，而 SIGKILL 路徑上 flush 不執行，關機前的 log 與稽核全丟。
- **WS 長連線不算 in-flight**（hyper 在 upgrade 當下就結束那條 connection future），所以**不要為了「讓 WS 主動收線」改 `socket.rs` 或往 `AppState` 塞關機訊號**——前提不成立。
- ⚠️ `DRAIN_TIMEOUT` + 存對局 2 秒 + 700ms（最壞 7.7 秒）必須明顯小於 docker stop grace period（compose 沒設，預設 10 秒）。要加長排水就得同時在 compose 設 `stop_grace_period`。

## Runtime 設定（app_settings）

`app_settings`（key / value / description / category）存可熱更新的設定。讀：`state.get_settings().get("key")`（sync）。寫：`PATCH /admin/settings/{key}`，service 寫 DB 後 `store.reload(pool)`。**新增設定 = 寫 migration 插一行（含 category），不必改 Rust**；不是純字串的（布林／整數／JSON）另在 `services/app_settings.rs` 的 `TYPED_KEYS` 加一行。

| key | 說明 / 驗證 | 生效 |
|-----|-------------|------|
| `site_theme` | 主題（forest / ocean / sky / sunset / sakura / grape / mono / `auto` = 每日輪播），非法 422 | 即時 |
| `default_color_mode` | light / dark / system | 即時 |
| `theme_rotation` | JSON `{"0".."6": <theme>}`（0=週日），key 齊全、值合法、拒 `auto` | 即時 |
| `home_features` | 首頁卡片 key 陣列；只驗形狀（不重複、≤50），**不驗 key 名**（registry 在前端 `libs/home-features.ts`） | 即時 |
| `enabled_features` | 功能開關，見下節；**嚴格驗 key 名**（權威在後端） | 即時 |
| `webauthn_rp_id` / `webauthn_rp_origin` | Passkey RP；平台保留 key；有跨欄位不變式（見下） | 即時 |
| `new_user_default_roles` | 新管理員預設角色（逗號分隔角色名）；平台保留 key | 即時 |
| `gov_tender_keywords` | 標案追蹤關鍵字（逗號分隔，空 = job 跳過） | 即時 |
| `{google,github,line}_{client_id,redirect_url}` | OAuth | 即時 |
| `cors_allowed_origins` | 逗號分隔，每項須為 `http(s)://host[:port]`，**拒 `*`**（`AllowOrigin::list` 遇到 `*` 會 panic，而 CORS 只在啟動讀，設錯會變成無限重啟） | 重啟 |
| `upload_base_url` | 圖片公開網址前綴 | 即時 |
| `image_webp_quality` | 後端 WebP 品質 1–100（不公開） | 即時 |
| `image_client_compress` / `image_client_quality` / `image_client_max_edge` | 前端上傳前壓縮（公開）；`max_edge` 也是後端原檔保留的長邊上限 | 即時 |
| `smtp_username` / `smtp_password` / `notify_email` | 通知信；`smtp_password` **write-only**（`SECRET_KEYS`，GET 回 `********`） | 即時 |
| `torrent_max_active` / `torrent_retention_days` / `torrent_max_total_size_gb` / `torrent_link_ttl_minutes` | torrent 併發、保留天數、容量上限（新增時已滿回 507；拿到真實大小後超過配額或磁碟剩不到 1GB 就判失敗，`lifecycle.rs::admit`）、連結效期 | 即時 |
| `torrent_metadata_timeout_seconds` | magnet metadata 的**讓位檢查間隔**（clamp 30–3600），見「Torrent」 | 下次啟動嘗試 |
| `log_db_level` | `logs` 表門檻 ERROR / WARN / INFO，見「應用日誌」 | 即時 |

- **API 上的值一律帶型別**（`SettingView`；`TYPED_KEYS` 的 `SettingKind`：Bool / Int / Json，沒列的是 Text）：DB 的 text 欄是儲存層限制，不讓它滲進契約 —— 否則 JSON 類設定變成「JSON 字串包在 JSON 裡」，每個消費端各自 parse、寫入前各自 stringify。`GET /admin/settings` 回 `BTreeMap<category, Vec<SettingView>>`（順序穩定）；PATCH 收型別值，`storage_value` 轉回字串後走同一套 `validate`（字串也收：`enabled_features` 的 `all` 本來就是字串）。typed → 存回的字串與原值一致，有測試釘住（設定頁原樣存檔不會改到 DB）。
- **批次更新** `PATCH /admin/settings` body `{ values }`：全部驗證（含跨欄位）通過才同一 transaction 寫入、reload 一次。存在理由是互相約束的設定組：逐 key 改的中間狀態必然違反不變式。目前唯一的跨欄位規則 `validate_webauthn_pair`：rp_id 必須是 rp_origin 的 hostname 或其上層網域（任一邊空 = 尚未設定，不檢查）。權限逐 key 判斷。逐 key 的 `PATCH /{key}` 也驗配對（拿另一半的現值比），整組換網域時一次改一個必然被擋，所以要走批次；平台頁 `/admin/platform` 存檔前也會檢查。
- **公開設定** `GET /settings/public`（無認證，讀記憶體）：白名單是 `PUBLIC_KEYS`，型別同上。DB 值壞掉轉不動時原樣回字串（不讓整個端點壞掉），前端 resolver 遇到型別不對就走預設。

## instance 功能開關（enabled_features）

每套部署可開關的功能（instance-per-merchant 的基礎）。

- **key 權威 = `structs/features.rs` 的 `Feature` enum**（blog / tools / roster / games / vocab / torrents / gov_tenders / message / food_log / file_transfer；`roster` 是純前端功能、後端沒有路由，key 只給前端導覽與 web-server 過濾）。核心永不受控：admin 基礎、members/oauth、ws 連線、logs/metrics、uploads。
- 值：`all` = 全開（新功能自動開）；key 陣列 = 白名單（新功能預設關）。PATCH 嚴格驗證（未知 key、重複都 422）。
- **平台保留 key**（`services/app_settings.rs::RESERVED_KEYS`：`enabled_features`、`webauthn_rp_id`、`webauthn_rp_origin`、`new_user_default_roles`）：沒有 `platform:read` 的人 GET 看不到、PATCH 要 `platform:update`。商家管理員拿 `setting:*` 管日常設定，碰不到這幾個 —— `new_user_default_roles` 列在這裡是因為能改它等於能指派角色。
- 檢查是 sync set lookup：`state.get_settings().feature_enabled(Feature::X)`，熱更新即時生效。三個攔截點：
  1. route：`routes.rs::with_feature`，關閉回 **404**（包在 auth 外層，連 401 都不回，不暴露功能存在）
  2. job：`AppJob::feature()`，scheduler 每次觸發時檢查
  3. ws：`dispatch_game` / `dispatch_transfer` 入口檢查，回 `error` / `transfer_error`（`reason: feature_disabled`）。啟動期唯一 gate：torrents 關閉時跳過 `sync_active`
- **新增可開關功能**：`Feature` 加 variant（+ `as_str` / `from_key` / `ALL`）→ route 掛 `with_feature` → 有 job 就補 `AppJob::feature()` → 前端 `libs/enabled-features.ts` 的 `BACKEND_FEATURES` 同步。
- 對照 `home_features`：純展示的清單容忍前端當權威，會影響 API 行為的開關不行。

## Torrent 下載（/admin/torrents）

磁力連結 → librqbit 下載到 `TORRENT_PATH/<info_hash>/` → 簽名 URL 取檔。狀態：`pending` → `downloading` → `completed` / `failed`。

| Endpoint | 權限 | 說明 |
|----------|------|------|
| `POST /` | `torrent:create` | 收 magnet，201；重複 409、格式錯 422、容量滿 507 |
| `GET /?status=&page=&per_page=` | `torrent:read` | 分頁列表；進行中的每筆附 `live`（同詳情） |
| `GET /storage` | `torrent:read` | 磁碟剩餘（statvfs）+ 配額用量 |
| `GET /search?q=&c=&f=` | `torrent:read` | 代查 sukebei RSS，每筆附可直接 `POST /` 的 magnet |
| `GET /{id}` | `torrent:read` | 詳情；進行中附 `live`（與 WS `torrent_progress` 共用 `TorrentLive`，單一來源 `manager.rs::live_progress`） |
| `POST /{id}/download_links` | `torrent:read` | 短效簽名下載連結（`torrent_link_ttl_minutes`） |
| `GET /{id}/files/{idx}?token=&inline=` | 簽名 token | 串流下載，支援 Range |
| `PATCH /{id}/pending` | `torrent:create` | 重設重跑 |
| `DELETE /{id}` | `torrent:delete` | 停任務 + 刪 DB + 刪磁碟 |

- **下載 token** 是獨立 JWT（purpose=`torrent_download`），不掛 JWT middleware；`sub` 是發行者 user id，下載時走 `load_identity` 即時重查 `torrent:read`，權限被拔或帳號被刪，已發的連結立即失效。
- **`inline=true` 只對 video/audio 生效**：torrent 內容不可信，`.html` / `.svg` inline 會在 api 網域被當頁面渲染。
- **搜尋走 RSS 不爬 HTML**（結構化欄位，用既有的 `quick-xml`，不必把砍掉的 scraper 加回來）。RSS **忽略分頁與排序、永遠回最新 75 筆**，排序由前端做。`c` 白名單、`f` 限 0–2、`q` ≤200 字，不轉任意字串給上游。逾時 15 秒（人在等）。quick-xml 的實體參照是獨立事件，`trim_text` 會吃掉 `A &amp; B` 的空白，所以整段收完才 trim（附測試）。
- **併發**：上限 `torrent_max_active`，超過排隊，完成/失敗/刪除自動補位（`sync_active`），每小時 cleanup job 順帶補一次當保險。`sync_active` 對每筆 spawn 獨立 task（序列 await 的話第一筆卡住會拖死整排）。
- ⚠️ **magnet metadata 解析在 `session.add_torrent()` 內部、librqbit 沒有逾時**，沒 peers 就無限卡住。逾時必須包在 `add_torrent` 這層（包在 `wait_until_initialized` 抓不到，那時 metadata 早就到手；`INIT_TIMEOUT` 管的是既有 piece 驗證）。
- **名額在 `add_torrent` 之前就佔位**（`active` map 存 `Slot { task, handle: Option }`）：不先佔位的話解析期間那筆不算併發，會被重複啟動。刪除時 `slot.task.abort()` 才砍得掉解析中的任務。
- **讓位只在有人排隊時發生**：`torrent_metadata_timeout_seconds` 是檢查間隔不是硬逾時 —— 對同一個 pinned `add_torrent` future 反覆 `timeout`，到點沒人排隊就繼續等。**不要改成硬逾時或短間隔輪替**：解析進度全在那個 future 裡，abort 等於從零重來，冷門種子需要的是不被打斷的時間。
- **輪替帳本**：`last_attempt_at` / `attempt_count`；`list_resumable` 排序 = 續傳中優先 → 沒試過 → 最久沒試。讓位且 `attempt_count < MAX_METADATA_ATTEMPTS`(3) 留在 pending（廣播 `torrent_retrying`），額度用完才 failed。拿到 metadata 或手動 reset 都歸零 —— 沒人排隊時一直等不會累積次數。
- 下載完成即從 session 移除（不做種）、寄 email 通知。進度不落 DB：watcher 每 5 秒讀 stats，有變動才廣播 `torrent_progress`。重啟時 `routes.rs` spawn `sync_active`，downloading 以 `overwrite: true` 重加續抓。
- 耗時：`started_at`（拿到 metadata，`COALESCE` 只寫第一次）+ `completed_at`；舊列 `started_at` 為 NULL，前端退回 `created_at`。
- 線上播放不轉檔（1 核 1G 撐不了即時轉碼），瀏覽器解不了的編碼就提示下載；token 過期由前端換新連結續播。

## API 慣例

- 分頁一律 `?page=1&per_page=50`（`structs/pagination.rs::PageQuery`，上限 200），回 `{ data, total }`（`Paginated<T>`）。**吃分頁參數的端點一律帶 total**：前端 `usePagedList` 是全站唯一的「載入更多」實作，缺 total 只能猜下一頁存不存在。count 與 list 用 `tokio::try_join!` 併發，**WHERE 抽成同一個 `XXX_FILTER` 常數**（兩份會漂移成 total 對不上 data）。`#[serde(flatten)] PageQuery` 行不通，別再試（見該檔註解）。
- POST 建立回 201（有 entity 就帶 body）；更新/刪除無內容回 204。
- **列表要給畫面顯示的關聯資料就在列表一起帶，不讓前端逐筆補查**（N+1；admin 的 GET 每支都進稽核，逐筆查等於開一次頁寫 N 筆稽核）。例：`GET /admin/users` 有 `role:read` 時每筆帶 `roles`（另一支查詢撈齊再分組）、`GET /admin/torrents` 進行中的每筆帶 `live`。關聯資料另有權限時依呼叫者權限決定帶不帶（整欄省略），不放寬。
- **畫面只要數量就給 COUNT 端點，不借列表端點數筆數**：借列表會把整份資料（會員、含 IP 的連線清單）抓回來只為了 `total`，稽核表也被寫成「有人查了個資」。後台儀表板走 `GET /admin/stats/overview`（`services/stats.rs::admin_overview`）一支回齊，每欄門檻 = 對應列表頁的權限 + 功能開關，沒過整欄省略；口徑比照列表頁（`blogs` 依擁有者、含隱藏）。新增儀表板卡片 = 這裡加欄位 + 前端 `admin/(main)/page.tsx` 的 `STATS`。
- 路由與 handler 名用資源名詞，不用 `get_*` / `fetch_*`。handler 名照該檔既有家族：單一資源檔用裸動詞（`list` / `detail` / `create` / `update` / `delete`），需區分才加名詞（`list_words`），批次用複數（`delete_messages`）。不要引入第三種風格。`/tools/convert_text` 是刻意的例外（計算工具不是資源）。
- **刪除走 `DELETE /資源/{id}`，不放 body**；查無回 404。
- **批次刪除走 `DELETE /資源?ids=1,2,3`**，回 200 `{ deleted: [...] }`；不存在的 id 略過不回 404（冪等）。有多選的資源**只開這支、不另開 `/{id}`**（兩支並存時同一個確認框會依選幾筆給不同結果）。`structs/batch.rs::IdsQuery` 在反序列化就擋空值 / 非正整數 / 超過 `MAX_BATCH_IDS`(100)。⚠️ **ids 刻意放 query**：audit 只記 method / path / query，放 body 就查不出刪了哪幾筆。上限對應前端 `components/admin/bulk-select.tsx`。
- **限流**（`middleware/rate_limit.rs`，per IP / 60 秒；IPv6 以 /64 計，WS 連線上限也是，見 `utils/net.rs::limit_key`）：tools 20、admin 登入 5（防爆破）、webauthn 10、留言板 messages 5、部落格留言 10。超過走 `RequestError::TooManyRequests`（429，統一形狀）。
- **「今天」一律用 `utils::date` 的 `taipei_now` / `taipei_today`**，`clippy.toml` 禁用 `Local::now()`：`Local` 取決於行程的 `TZ`，生產 image 的 `ENV TZ=Asia/Taipei` 一旦拿掉，台北 00:00–08:00 的「今天」會悄悄變成昨天。
- **403 要帶原因用 `AuthError::ForbiddenAction(String)`**（改自己的角色、刪自己、指派 super_admin）。不要為了帶訊息改回 400 —— 請求沒壞，是這個身分不能做這件事。

### 錯誤回應只有一種形狀

`errors.rs` 的 `{ code, message, details?, request_id }`。**不要寫 `(StatusCode::X, "字串")` 這種裸回應**（客戶端要 parse 兩種格式、也拿不到 `request_id`）；要新的狀態碼就先去 `errors.rs` 加 variant。`SystemError` 對外訊息一律換成通用字串，細節只進 log。

沒經過 handler 的錯誤由三道守住：

1. **`extract.rs` 的 `Json` / `Query` / `Path`**：rejection 轉 `AppError`。`clippy.toml` 禁用 axum 原生版（漏用沒有執行期徵兆，只能靠 lint）；例外只有 `extract.rs` 與 `errors.rs`，以模組層級 `#![allow(clippy::disallowed_types)]` 標註。
2. **`middleware/error_shape.rs`**：layer / Router 直接吐的 408 / 413 / 405。判斷條件是「4xx/5xx 且 content-type 不是 JSON」，**不列舉狀態碼**（多一個 layer 就又漏一種）。原 header 保留（405 的 `Allow` 是協定要求）。
3. **`errors.rs::handle_panic`**：handler panic，見「應用日誌」。

**狀態碼沿用原本那個**（`RequestError::Rejection { status, message }`），只換 body；逐一映射到既有 variant 會在上游新增拒絕原因時悄悄改掉狀態碼。**path 參數例外：4xx 一律 404**（`extract.rs::path_to_app_error` → `NotFound`）。path 是資源位址的一段，`/blogs/null` 解析不了 = 這個網址底下沒有資源；回 400 的話每個拿網址列參數打 API 的前端頁面都得把 400 也當成不存在，漏一處就是 500 頁。「整類 → 404」是定義不是逐種映射，不會隨 axum 漂移。

### 請求逾時 60 秒、health

- `TimeoutLayer` 60 秒，逾時回 408（經 `error_shape` 正規化）。**60 秒對齊 nginx 的 `proxy_read_timeout`**，超過 client 早就收到 504。⚠️ **不要調更短**：api vhost 開了 `proxy_request_buffering off`，計時包含使用者的上傳時間。串流回應（WS 101、`ServeFile`）先回 header，串流時間不算。
- 掛在 `error_shape` 內層（程式碼順序在其前）才吃得到正規化；在 `TraceLayer` 內層才有 span。
- `GET /health`：存活探針，**刻意不查 DB / Redis**（加了外部依賴，DB 抽風時整站會被監控判死）。`/` 沒有路由，404 是正常的。

## WebSocket 推送

- `AppState::broadcast(event, data)` 推給**所有**連線（含匿名訪客）—— **只用於公開資訊**（目前只有 `blog_created`，隱藏的文章不發）。
- `AppState::broadcast_to_admins(event, data)` 只推給 ticket 換來的 admin 連線（持 `ws:read`）—— **含個資（IP / UA / 管理員名）或後台作業的事件一律走這個**：`user_joined` / `user_left`、`torrent_*`。
  - 代價：收得到的條件是「有 `ws:read`」而不是 `torrent:read`。目前只有 super_admin 用這個功能所以無感；**商家 instance 要把 torrents 開給分權角色時，得把權限集存進 `TrackedConnection`、改成依權限過濾**。
- 事件型別是 `structs/ws.rs::WsEvent`。新增事件：加 variant 後重產前端型別（`WsEventType` 由 ts-rs 產生，見「前端型別由 ts-rs 產生」）。事件名不要在 route 裡手寫字串（前端對照表會跟著漏）。
- 所有送出端走 `envelope(type, data)` / `game_envelope(game, type, data)`，應用層訊息一律 `{ type, data, game? }`。`process_message` 收到非 JSON / 未知訊息一律忽略（不 echo）。admin 點對點直送 = `{ type: "admin_message", data: { content, from } }`。

### 送出路徑：每條連線一個佇列 + 一個 writer task

送出端是 `state.rs::WsOutbox`（bounded mpsc，`WS_OUTBOX_CAPACITY` = 128 **批**，加一個收線用的 `Notify`）。寫出由 `services/ws/socket.rs::write_loop` 獨占（唯一持有 `SplitSink`），`send_to` / `send_many` / `broadcast` 都只是同步 `try_send`。

| 情況 | 處理 | 結束原因 |
|------|------|------|
| 佇列滿（對端不讀） | `push` 回 false 並 notify，writer 立刻收線（寫出途中也聽得到） | `backpressure`（WARN） |
| 單批寫出超過 `SEND_TIMEOUT`（10 秒） | writer 收線 | `send_timeout`（WARN） |
| 寫出錯誤（關頁、TCP reset） | writer 收線 | `send_error`（debug，常態） |

為什麼這樣設計：若改成每次送出 spawn task 搶 sink 鎖，對端不讀時鎖永不釋放、task 無上限累積，ping 也卡在同一把鎖上讓 Pong 逾時永遠不執行 —— 匿名公開的 `/ws` 就成了記憶體耗盡面。

**送出順序**：一批 = channel 一格，writer 整批寫完才取下一批。

| API | 順序保證 |
|-----|------|
| `send_to(addr, msg)` | 同一呼叫端連續呼叫保持先後 |
| `send_many(addr, msgs)` | 按 `msgs` 順序抵達，整批不被插隊 |
| `send_outbox(outbox)` | 同收件人保持順序（遊戲框架的 `flush` 走這個） |

依賴順序的協定：阿瓦隆開局同批有私有 `role_assigned` 與公開階段訊息，前端的 `your_seat` 只從前者取；2 人局的 `move_made` 與 `game_over` 同理。**多則要原子送出就走 `send_many`**。分組邏輯是純函式 `group_by_addr`（附順序測試）。

### Ping / Pong 與連線結束摘要

- 每 `PING_INTERVAL_SECONDS`(30) 發 Ping，連續 `PONG_TIMEOUT_SECONDS`(75) 沒 Pong 就收線並 `cleanup_connection`（含遊戲斷線處理）。**不能只靠 send 失敗**：對端消失但 TCP 沒斷時寫入會先進 kernel buffer 而「成功」，連線與遊戲桌位會掛好幾分鐘。瀏覽器會自動回 Pong，收不到就是真的沒人了。
- 連線結束記一行 **INFO** 摘要（`reason` / `duration_secs` / `messages`）。`reason`：`client_close` / `stream_end` / `recv_error` / `flood` / `pong_timeout` / `backpressure` / `send_timeout` / `send_error` / `*_task_error`（task panic）。INFO 而非 debug，是因為生產 `RUST_LOG` 天花板是 info，debug 在生產根本不存在。逐則收送失敗維持 debug（關分頁是常態）。
- `handle_socket` 掛一條 `ws` span（`conn` / `ip` / `user` / `request_id`，`instrument` 顯式帶過去 —— `on_upgrade` 的 future 在另一個 task 跑，span 不會自己跟過去）。log target 是 `api_server_axum::services::ws::socket`。

### 連線防護：per-IP 上限 + 每連線令牌桶

`/ws` 是匿名公開端點，HTTP 限流管不到。判斷在 `services/ws/guard.rs`（純記憶體）：

| 防線 | 值 | 行為 |
|------|----|------|
| per-IP 連線數 | `MAX_CONNECTIONS_PER_IP` = 12 | **握手前**擋，回 429，不佔桌、不記到訪。admin（ticket 身分）不受限 |
| 單則訊息 / frame 大小 | `MAX_MESSAGE_BYTES` = 256KB | 握手時設給 `WebSocketUpgrade`，超過由 tungstenite 直接斷線。**不可拿掉**：預設 64MB，令牌桶只數則數，12 條 × 64MB 就超過 mem_limit 320m。合法訊息最大是 `transfer_offer`（relay 上限 64KB），加大協定訊息前先確認沒碰到這條 |
| 每連線收訊 | `MessageBudget` 容量 30、每秒補 6 | 超量的 Text/Binary 在 JSON parse 前丟掉（控制幀不計），第一則丟棄回 `{type:"error",data:{reason:"rate_limited"}}` + WARN；累計 `MAX_DROPPED_MESSAGES`(200，在 `socket.rs`) 才收線 |

- **超量不立刻收線是刻意的**：前端會自動重連，一超量就關等於送對方一個重連迴圈；丟棄已讓灌訊息沒有收益。
- `rate_limited` 走 `envelope` 不是 `game_envelope`（連線層級的事）。前端 `useRoomBase` 因此對不帶 `game` 的 `error` 放行。
- 遊戲 hub 另有數量上限 `MAX_TABLES`(200) / `MAX_ROOMS`(100)，給多來源的縱深。

### admin 身分：一次性 ticket

**JWT 不走 WS URL query**（會進 access log）。流程：`POST /admin/ws/ticket`（需 **`ws:read`**）→ Redis `ws:ticket:{uuid}` = 管理員顯示名（`users.name`），TTL 30 秒 → `/ws?ticket=` 握手時 `GETDEL` 一次性消費。無 ticket 或票失效 = 匿名連線。這個值在程式與 wire 上叫 `user_name`。

⚠️ **`/admin/ws/ticket` 的權限必須與 `GET /admin/ws/connections` 一致（都是 `ws:read`）**：ticket 連線收得到 `user_joined` / `user_left`（含 `real_ip` / `user_agent`），門檻較低的話，查不到連線清單的人能改走 WS 拿到每個訪客的個資。admin 端點（`routes/ws.rs::admin`，掛在 `/admin/ws`）：`GET /connections`、`POST /messages` 照一般 admin 規則進稽核；`POST /ticket` 每次 WS 重連都打，刻意不進稽核（直接掛 `authorize_and_load`）。

### 檔案直傳 signaling（`transfer_*`）

後台 `/admin/transfer` 讓同一 admin 帳號的裝置用 WebRTC DataChannel 互傳檔案，**檔案不經後端**，後端只轉發 SDP。協定權威 `protocol/transfer-wire.md`（改協定 = 同一 commit 改前後端與該檔）。

- 實作 `services/ws/transfer.rs`。信封帶 `game` → `dispatch_game`，不帶 → `dispatch_transfer`（只認 `transfer_*`）。
- 房間狀態 = `TrackedConnection::transfer_ready`；連線移除時自然消失，`cleanup_connection` 對同帳號其他裝置重推 `transfer_peers`。
- **只在 `user_name` 相同的 admin 連線之間轉發**（`check_relay`，附測試）；匿名連線只會收到 `transfer_error`。`data` 超過 64KB 回 `too_large`。
- 不做 trickle ICE（每次傳輸只有 offer / answer 兩則上行，碰不到令牌桶）；只用 STUN，要加 TURN 只改前端 `ICE_SERVERS`。不經 `WsEvent` enum。

## 對戰遊戲框架（複用 `/ws`，點對點）

Server-authoritative，匿名可玩。回合制 2 人：象棋 chess / 五子棋 gomoku / 暗棋 banqi / 西洋棋 western_chess / 圍棋 go；N 人：阿瓦隆 avalon、農場 farm。**協定權威 `protocol/games-wire.md`**（改協定 = 同一 commit 改前後端與該檔）。

- **2 人框架 `games/common/`**：`GameEngine` trait（`initial` / `turn` / `side_label` / `try_move` / `status` / `hints`）+ 泛型 `HubInner<E>` / `service::*`。大廳、桌位、配對、Fischer 計時（預設 300s + 30s/步）、斷線、timeout watcher 全泛型；新遊戲只寫純引擎 + `impl GameEngine`。
- 純引擎 `games/<game>/engine.rs`（零 IO），測試在 `engine/tests.rs` 子模組。
- **註冊表**：`games/registry.rs` 的 `AnyHub` enum + `GameRegistry`。enum match 單型化呼叫泛型 service，**無 dyn / 無 async-trait**。state / ws / routes 全 game-agnostic。
- hub = `Arc<Mutex<HubInner<E>>>`；`Table` 兩態 `Waiting{host}` / `Playing(Game)`；一條連線同時只能在 queue 或 table 其一。大廳自選桌與快速配對並存。
- **不經 `WsEvent` / `broadcast()`**：`send_to` 點對點，大廳更新只送 lobby 訂閱集，整批 outbox 走 `flush` → `send_outbox`（保證順序）。
- **合法步提示 `hints`**：只推給當前輪到的一方（`match_found` 與每次 `move_made` 之後同批送）。**不是權威**（判定只有 `try_move`），但必須由 server 出，否則前端得複刻棋規。圍棋只送禁著點（可下點前端看得出來）；五子棋不實作；暗棋在複本上試走（規則仍只有引擎一份）。
- **新增 2 人遊戲**：engine（+ 測試）→ `game.rs` `impl GameEngine` → `games/mod.rs` → **只動 `registry.rs`**（`AnyHub` variant、`handle` / `disconnect` / `snapshot` / `spawn_watcher` 各一臂、`new()` 註冊）→ 更新 wire 協定。
- **N 人遊戲（avalon / farm）** 走 `common/room.rs` 的泛型房框架：`RoomKind` trait + `RoomHubInner<K>` / `Room<K>`，大廳、房間、座位、斷線、`start_game`、`broadcast_to_room` 共用。各遊戲留 `engine.rs` + `hub.rs`（impl RoomKind）+ `service.rs`（遊戲專屬指令）。avalon 有私有角色推送；farm 完全資訊、全盤廣播，所以 `SEAT_IN_ROOM_UPDATE = true`（要判 `myTurn` 又沒有私有訊息可夾帶 seat；avalon 也開，接回等待房的人要靠它認出自己是不是房主）。
- **N 人房斷線接回**：`RoomKind::RESUMABLE`（目前只有 avalon）開啟後，斷線只把座位標成 `Conn::Offline`、保留 5 分鐘（等待中 2 分鐘），逾時由每次斷線各自 spawn 的計時移除（每 10 秒看一次房間狀態，離線期間對局結束就改用等待中的期限，見 `check_hold`）。憑證 `seat_token` 是每座位一個 UUID，**等同該座位的私有角色，不可進廣播**。離線座位**刻意不留 `SocketAddr`**：反向代理後的 port 會重複使用，留著的話私有角色可能送給之後拿到同一個 port 的陌生人。房間滿額時先清「全員離線」的房。對局結束走 `finish_game` 回到等待房（farm 仍是 `dissolve_room`），結局以「每人自己的訊息」存在 `Player.result`，不留對局狀態 —— 等待房座位會遞補，舊狀態的座位號對不上。其他遊戲要支援：開 `RESUMABLE` ＋實作 `push_resume`。
- **部署重啟保局**（`common/room/persist.rs`，目前只有 avalon）：收到 SIGTERM、排水後把房間存進 Redis `game:{game}:saved_rooms`（TTL 10 分鐘），下一個行程在開始收連線前 `GETDEL` 載回，座位全部標成離線、重新起算保留時間，玩家走原本的 `resume_room` 接回。
  - ⚠️ **改 `AvalonState` / `Options` / `Saved*` 的欄位或意義，要把 `hub.rs` 的 `SAVE_VERSION` 加一**；版本不符整份丟棄（那次部署會中斷對局），不做遷移。
  - 存檔後 hub **永久鎖住**到行程結束：WS 這時還活著，放開的話玩家的動作會成功卻沒存到，或收到 `resume_failed` 而丟掉憑證。
  - 收不到 SIGTERM 的情況（panic 退出、OOM）不保局。刻意不做每步存檔：每個會改狀態的地方都要接，漏一個要到當機時才發現。
  - 存檔含座位憑證與角色，**不可進 log**。其他遊戲要支援：先能斷線接回，再 impl `PersistentRoom` 並加進 `registry.rs` 的 `load_saved` / `save_and_freeze`。

## 身份識別：user vs member

| | user（後台管理員） | member（前台會員） |
|---|---|---|
| 登入 | name + password 或 passkey | OAuth（Google / GitHub / LINE） |
| JWT role | `"admin"` | `"member"` |
| middleware | `authorize_and_load` | `authorize_member` |
| extension | `AuthenticatedUser`（含 permissions） | `AuthenticatedMember`（只有 member_id） |
| table | `users` | `members` + `member_oauth` |
| RBAC | 有 | 無 |
| 續期 | `POST /admin/auth/refresh`（未過期 Bearer → 新 1h token） | `POST /oauth/refresh`（jti rotation） |
| 裝置 | 每 user 一把 hash `user:login:{id}`，欄位 = 每次登入的 session id（token 的 `sid`），各裝置獨立；改密碼 / 刪帳號 = 全部撤銷 | 每張 refresh token 一把 `member:refresh:{member_id}:{jti}`，各裝置獨立；續期後舊的留 60 秒寬限給同時續期的分頁 |
| 回應 | `{ access_token }` | `{ access_token, refresh_token }` |

兩套完全獨立，不共用 JWT、middleware、table。admin 的登入識別是 `users.name`（不是 email）。

**admin token 必須帶 `sid` 且對得上 Redis 的欄位才算登入**：web-server 與 backend 共用 `kawa.env`，容器環境裡有 `JWT_SECRET`（程式不讀，但 HS256 拿到就能簽），session 只認 user id 的話，前端被打穿的人能在管理員在線期間自簽 admin token。sid 只存在 valkey，前端在 compose 的 `edge` 網路碰不到。
- 沒有 `sid` 的 admin token 一律 401（不退回只看 user id）。
- claim 刻意叫 `sid` 不叫 `jti`：refresh token 的必填欄位是 `jti`，admin token 帶 `jti` 就能被當成 refresh token 解開。access / refresh / admin 三種 token 互相冒用只靠必填欄位擋，`services/oauth.rs` 的測試守著，**不要給 `Claims.role` 或 `RefreshClaims.jti` 加 `#[serde(default)]`**。
- **改任何 Redis key 的值型別（字串 ↔ hash / set…）一定要換 key 名**：production 的 valkey 有持久化，舊型別的 key 會留到 TTL 到期，沿用舊名 = 那段期間 WRONGTYPE 500。測試與 e2e 都是拋棄式 valkey，抓不到。
- 會員 token 仍是無狀態（只驗簽章），前端被打穿可以冒充會員；要根治就把 `kawa.env` 拆成前後端各自一份，`JWT_SECRET` 只給 backend（web-server 不驗簽章，不必換非對稱簽章；但退回 Next.js 舊 image 時仍要有它）。

### Admin passkey（WebAuthn）

密碼登入的可選升級（密碼永遠保留）。驗證成功後走 `services/auth.rs::complete_admin_login`（與密碼登入同一支）。

- `services/webauthn.rs` + `repositories/passkeys.rs`（`user_passkeys`，一 user 多把，整包 `Passkey` 存 jsonb）；user handle 是 `users.webauthn_user_handle`（隨機 uuid）。
- 端點在 `/admin/auth` 下：`POST /passkeys/register/begin|finish`（保護）、`POST /passkeys/login/begin|finish`（公開，限流 `webauthn` 10/60s）、`GET /passkeys`、`DELETE /passkeys/{id}`（只能動自己的）。
- 挑戰狀態存 Redis（`webauthn:reg:{user_id}` / `webauthn:auth:{auth_id}`，TTL 300s），finish 時 GETDEL 防重放。取不到 = 過期或已用過 → **410**（`WebauthnChallengeExpired`），驗證失敗 / 憑證不存在 → 401，前端靠狀態碼分辨要重拿挑戰還是報錯。
- RP ID / origin 走 app_settings 平台保留 key（不吃 env）；reload 時重建 `Webauthn`，缺漏或無效 = None，passkey 端點回 500，密碼登入不受影響。**有人建 passkey 後 RP ID 不可改**（改 = 全部作廢）。
- ⚠️ `begin_registration` 必須把 challenge 的 `resident_key` 改成 `Required`，否則註冊成功但登入頁 autofill（Conditional UI）永遠不出現（有測試守著）。

## 權限檢查（RBAC）

route group 掛 `authorize_and_load`（`with_auth` 已包），handler 內 `auth_user.require_permission(Perm::RoleRead)?`（無權限 403）。

### ⚠️ `role_permissions` 實際上是空的，別從 baseline migration 推論

`20260705100000_restrict_user_admin_default_role` 把整張 `role_permissions` 刪了。現況：guest / member / admin（role 1–3）**零權限**；super_admin（role 4）的全權來自程式；其餘權限由 super_admin 在後台「角色」頁逐一勾；`new_user_default_roles` = `admin`，所以新管理員預設零權限。

**要確認「誰真的能打某支端點」一定查 migrate 完的 DB**：

```sql
SELECT p.resource||':'||p.action FROM role_permissions rp
  JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = 3 ORDER BY 1;
```

推論：今天的 `/admin/*`（除 `/admin/auth/*` 自助端點）實際上只有 super_admin 和被勾了權限的自訂角色（目前只有 `log_reader`）打得到。但**任何權限一旦被勾給自訂角色，對應的越權路徑立刻成立、不需改程式** —— guard 該補還是要補。

### super_admin

- 自動擁有所有 permissions（`repositories/roles.rs::get_permission_strings` 對 super_admin 直接回整張 `permissions` 表）。
- **不能透過 API 指派**（`services/roles.rs::ensure_assignable`：建立使用者、`PUT /admin/users/{id}/roles`、`new_user_default_roles` 三條路都擋），連 super_admin 自己也不行，回 403 `ForbiddenAction`。要多一位只能改 DB。
- **只有 super_admin 能刪除 super_admin 帳號或改他的角色**（`ensure_can_manage`）；非 super_admin 也刪不掉含有自己沒有的權限的角色。

### 內建角色

guest / member / admin / super_admin 不可刪、不可改權限組（`repositories/roles.rs::ensure_not_built_in`；允許改就能把自己所屬角色補滿權限來提權）。清單只在 `structs/roles.rs::is_built_in_role`，角色回應帶 `built_in` 給前端藏按鈕，前端不另存清單。

### 新增 permission

1. 新 migration 在 `permissions` 插入（`resource`, `action`）
2. `structs/roles.rs` 的 `perms!` 對照表加一行 `YourVariant => "resource:action"`（enum、`as_str`、測試用 `ALL` 都由這張表產生）
3. handler 用 `Perm::YourVariant`

**`permissions` 表與 `Perm` 必須一一對應**：功能移除時，variant 與權限列（新 migration DELETE）一起刪，否則後台勾得到、勾了卻沒作用。測試 `perm_strings_match_seeded_permissions` 依序掃 migrations 算出表內剩下的權限、與 `Perm::ALL` 雙向比對（字串打錯 = 靜默 403、孤兒權限都會紅）。它只認 INSERT 的 `('res', 'act'` 元組與 DELETE 的元組 / `resource = '…' AND action = '…'` 兩種寫法，新 migration 照這兩種寫。

### 身分快取：一把 key 裝齊三件事

middleware 每個 `/admin/*` 請求要顯示名、`is_super_admin`、權限清單，三者失效條件相同，存在同一把 key：`user:identity:{id}` = `structs::auth::CachedIdentity`，TTL 1 小時。

- **Redis→DB fallback 只有一份**（`services/auth.rs` 私有 `identity_or_load`）：命中 = 零 DB；miss 時兩支查詢 `try_join!` 併發，回寫失敗只 WARN。回 `None` = 帳號已刪 → 未授權。
- 入口：`authenticate_admin`（middleware；session（`HEXISTS user:login:{id} {sid}`）與身分快取用 `get_login_and_identity` 一個 pipeline 取齊）與 `load_identity`（torrent 簽名連結重查）；登入預熱直接呼叫 `identity_or_load(..., None)`。JWT 本身由 `middleware/auth.rs::decode_admin_id` 驗。
- 登入時（`complete_admin_login`）把快取當作 miss 重載並覆寫（登入是重新確認身分的時點，不沿用舊快取）。`set_user_roles` / `set_role_permissions` / `delete_role` / 刪除使用者時自動失效。
- ⚠️ **`name` 能被快取的前提是 `users.name` 不可變**。哪天加改名端點，那支必須呼叫 `redis::invalidate_user_identity`。
- 快取值解不開（換過形狀的舊值）視同 miss，不讓一顆壞 key 打掛整個 `/admin/*`（附測試）。

## 前端型別由 ts-rs 產生

`cargo test` 時 ts-rs 把標了 `ts_rs::TS` 的 struct 寫成 `web-ui/types/generated/*.ts`（進版控，前端 build 不需要 Rust），前端在 `types/{resource}.ts` 取別名後使用。只想重產就跑 `cargo test export_bindings`。後端 CI 會清空重產再比對，沒一起 commit 就紅燈。**產物不要手改**。

- 標註一律包在 `cfg_attr(test, …)`，ts-rs 只是 dev-dependency，不進正式 binary。設定在 `backend/.cargo/config.toml`（輸出目錄、`i64` 輸出成 `number`）。
- 前端會用到的回應／body：derive 下面加 `#[cfg_attr(test, derive(ts_rs::TS), ts(export))]`。只被 `flatten` 的不加 `ts(export)`。Rust 的 `///` 會變成前端的 JSDoc，欄位說明寫在後端就好。
- ⚠️ **`skip_serializing_if = "Option::is_none"` 的欄位一定要加 `#[cfg_attr(test, ts(optional))]`**：漏了不會報錯，但會產出 `T | null`，而實際是整欄不存在（`undefined`）。
- body（只有 `Deserialize`）有 `Option` 欄位時用 `ts(export, optional_fields = nullable)`，前端才能省略不送。
- **固定值的 `text` 欄位用 enum、固定形狀的 `jsonb` 用具名型別**，不要用 `String` / `Value` 再手寫 `ts(type = "…")`：`#[derive(sqlx::Type)]` + `#[sqlx(type_name = "text", rename_all = …)]`（`varchar` 欄位要寫 `"varchar"`），jsonb 用 `#[sqlx(json)]`／可空用 `#[sqlx(json(nullable))]`。⚠️ 代價是讀到不認得的值整支查詢 500，所以**新增列舉值先上程式、再寫資料**；rollback 前先確認 DB 沒有新值。`web-ui/e2e/admin-typed-columns.e2e.ts` 逐欄從真 PG 讀一次。手寫 `ts(type)` 只剩 `Log.fields` 與 `SettingView.value`（內容本來就任意）。
- 刪除或改名 struct 後，本機舊的產物不會自己消失，要手動刪（CI 會抓到）。
- **不涵蓋**：哪支端點回哪個型別（仍由前端 `api/*.ts` 指定）、WS 信封與遊戲協定（權威在 `protocol/`）、`json!` 直接組的 payload、`GET /settings/public`（前端刻意宣告成 `unknown`）。

## 儲存層與圖片上傳

`Storage::from_env()` 讀 `UPLOAD_PATH`；`upload(data, ext, base_url)` 只落地已處理好的 bytes。新增儲存後端：`Storage` enum 加 variant，`upload` / `delete` 補分支。

- **公開網域一律 `media.kawa.homes`**（nginx 直出 `/srv/kawa/uploads`），`upload_base_url = https://media.kawa.homes`。DB 內已無舊網域 URL；`axum.kawa.homes/uploads/*` 在 nginx 是 301，只為接 repo 外的舊連結。backend 的 `GET /uploads/*`（`ServeDir`）生產打不到，保留給本機開發（`upload_base_url` 設 `http://127.0.0.1:3000/uploads`）。
- ⚠️ `20260728000000_media_domain_backfill` 的 down 是**刻意 no-op**（反向替換會連新圖一起改壞）。`sqlx migrate revert` 跑它會「成功」但什麼都沒回退，要回退請從備份還原。

圖片處理在 `services/images.rs`（storage 不驗內容）：

- 用 `image` crate 實際 decode 驗證，非圖片 / 損毀 / 超限回 400，不落磁碟。上限：單邊 16383px（libwebp 上限）、總像素 40MP、decode alloc 128MB —— 擋 decode bomb。
- **同時只處理一張**（`MAX_CONCURRENT_IMAGE_JOBS` = 1）：單張峰值可到 200MB+，backend `mem_limit` 320m。**這個值看記憶體不看核心數**，要調高先調 `mem_limit`。permit move 進 `spawn_blocking` 閉包、處理完才放（留在 async 函式裡的話，client 斷線 drop future 時 permit 先放掉而 decode 還在跑）。
- 統一轉 lossy WebP（順帶剝 EXIF）；GIF 驗證後保留原檔（避免動畫被壓成第一幀）。品質讀 `image_webp_quality`，壞值 fallback 80。
- **WebP 原檔保留**：已是 WebP、長邊 ≤ `image_client_max_edge`、`is_clean_webp` 通過，三者全中就存原 bytes（避免前端已壓過的圖再二次有損）。`is_clean_webp` 是 RIFF chunk **白名單**（`VP8 ` / `VP8L` / `VP8X` / `ALPH` / `ICCP`）+ RIFF 長度必須等於檔案長度：EXIF/XMP（GPS 洩漏）、動畫、未知 chunk、尾端夾帶資料一律退回重編碼。
- **CPU 密集的呼叫一律包 `spawn_blocking`**（1 核機上同步跑會佔住 async worker）：bcrypt（`services/auth.rs` 三處）、`process_image`、`services/tools.rs::convert_text`（zhconv）。**公開端點另限輸入長度**：`convert_text` 限 256KB（主要擋記憶體，CPU 成本不高）。
- multipart 只處理有 `file_name` 的欄位。
- `images.size_bytes` = 實際落地 bytes；`width` / `height` / `blur_data_url`（長邊 16px 的 WebP q50 data URL，約 160 bytes；編碼失敗為 NULL 不擋上傳）在 `process_image` 順手產生。舊圖已回填完畢、回填程式已移除；**還原這些欄位上線前的 DB 備份時**，回填程式在 commit `e9cd39b`（size）與 `1c54ee8`（placeholder）撈得回來。

### 部落格列表的摘要與封面

- `GET /blogs` 列表項帶 `cover: { url, width, height, blur_data_url } | null`：取內文第一張**站內上傳**圖（前端縮圖端點 `/image/` 只收站內媒體網域的圖），整頁一次批次查 placeholder。
- **`title` / `excerpt` / `cover_url` / `image_count` 是 `blog_contents` 表欄位，存檔時算**（`services/blogs.rs::list_summary` 是唯一算法）。列表查詢因此不撈 markdown。摘要規則：標題行、「整行只有一個連結」的行不進摘要，code block 先剝；只有圖片的文章摘要為空，前端改顯示「N 張照片」。
- `excerpt IS NULL` = 尚未算過，啟動時 `backfill_summaries` 補算。⚠️ **改了摘要演算法、或用 SQL 直接改寫 `blog_contents.markdown` 時，要另寫 migration 把 `excerpt` 設回 NULL**，否則列表一直顯示舊值。
- `GET /blogs/{id}` 回 `BlogDetail` = 文章 + `images`（markdown 圖片 URL → 寬高與模糊預覽，只收站內圖）+ `prev` / `next`（依 `(created_at, id)`）。
- **後台文章管理的擁有者只由 session 決定**（不吃 author 參數）：列表、修改、刪除都只動自己的文章，super_admin 全站。後台列表項（`AdminBlogListItem`）不含 markdown；PUT 收 `{ markdown, tags, locale?, translations? }`，**標題不收**，由後端取 markdown 的第一個標題（`services/blogs.rs::extract_title`，沒有就 NULL）。
- **文章分兩張表**：`blogs` 只放各語系共用的（作者、標籤、時間、`original_locale`），內容在 `blog_contents`（`(blog_id, locale)` 一列，**原文也是其中一列**）。原文可以是任一語系，建立時由 PUT 的 `locale` 決定（省略 = zh-TW）、之後不能改（422）。原文那列一定存在：與文章同一個 transaction 寫入、service 不讓刪，讀取端的 INNER JOIN 靠這點。
- **讀取**：公開的 `GET /blogs`、`GET /blogs/{id}` 收 `?locale=`，有該語系就整份用它（標題、摘要、封面、內文、前後篇標題都來自同一列，`repositories/blogs.rs::content_join`），沒有就回原文、不是錯誤；單篇回 `locale`（實際語系）與 `locales`（有哪些版本，**原文在最前**，前端 canonical 靠這個順序），列表只回 `locales`。後台不帶 locale、一律看原文。
- **寫入**：PUT 的 `markdown` 是原文，其他語系放 `translations: { <locale>: string | null }`。**沒列到的語系不動**（後台編輯器只送原文），`null` = 刪除。語系是封閉列舉 `ContentLocale`，前端 `i18n/routing.ts` 加語系時要同步（`scripts/kawa-post` 的 `CONTENT_LOCALES` 也是）。翻譯是否落後原文可由 `blog_contents.updated_at` 比出來（同一次 PUT 寫的值相同），目前沒有畫面用到。
- **隱藏文章**（`blogs.hidden`）：所有公開端點都當它不存在 —— 單篇 404、不進列表／搜尋／前後篇／標籤篇數、留言讀不到也寫不進去（404）。後台照常列出與編輯，內容、留言、標籤、圖片都不動，切換不改 `updated_at`。
  - ⚠️ **新增任何讀 `blogs` 的公開查詢都要帶 `NOT b.hidden`**（列表共用的 `PUBLIC_FILTER` 已含，其餘各自寫），漏了沒有任何徵兆。
  - 切換走 `PUT /admin/blogs/{id}/visibility`；PUT 文章的 `hidden` 選填，**省略 = 維持原狀**，所以編輯器存檔不會把隱藏的文章變公開。
  - 隱藏的文章存檔**不廣播 `blog_created`**（標題會送到所有訪客），重新公開時才廣播。
  - 後台讀單篇走 `GET /admin/blogs/{id}`（有擁有者檢查，隱藏的也拿得到）。
  - 圖片檔本身是公開網址，隱藏文章不會擋；`GET /blogs` 系列有 60 秒的 HTTP 快取，直接打 API 的人最多晚這麼久才看不到。
- ⚠️ **圖片引用要算所有語系**（`services/blogs.rs::diff_images`）：只看原文的話，英文版專用的圖表會在下次改原文時被當成沒人用。**別篇文章也算**：標 unused 與排程刪除都用 `repositories/images.rs` 的 `NOT_REFERENCED` 再查一次全部內容。排程只刪「變成 unused 滿 7 天」（`images.updated_at`，不是上傳時間）的圖，所以本機草稿裡的圖有 7 天可以存檔。
- **標籤三張表**（`services/blog_tags.rs`）：`tags`（`slug` = 網址 `?tag=` 的代號）、`tag_labels`（各語系名稱，**zh-TW 一定有**，其他語系沒有就退回它）、`blog_tags`（文章 ↔ 標籤，`position` 保留作者排的順序）。**文章回應的 `tags` 只有代號**，名稱一律由 `GET /blogs/tags` 給，翻譯只有一份來源。
- **PUT 文章的 `tags` 收名稱**（任一語系）或代號，不分大小寫；沒有的就地建立（名稱記在 zh-TW、代號由 `slugify` 產生，中文名的代號就是中文，之後在後台改）。所以**一個字串只能對到一個標籤**：新增、修改時代號與名稱不能和別的標籤的代號或任一語系名稱相同（409）。
- **標籤是全站共用的**：有 `blog:update` 可以新增，改、合併、刪除僅 super_admin（會動到別人的文章）。這些操作不動 `blogs.updated_at`。沒有文章在用的標籤不會自動刪（留著翻譯），計數端點不列它。
- 公開與後台列表的 `q` 同時比對內文（**任一語系**，吃 `blog_contents.markdown` 的 trgm 索引）與標籤名稱（同樣任一語系）。

## 環境變數

完整表格在 `README.md`「環境變數」（改 env 要同步那份）。必填只有 `DATABASE_URL` / `REDIS_URL` / `JWT_SECRET`。

- 只認 `REDIS_URL`（`repositories/redis.rs::redis_url_from_env`），`REDIS_HOST` 沒有作用。
- **`APP_PORT` 在生產是假旋鈕**：3000 被 nginx upstream 與 `kawa.env` 的 `API_URL` 寫死，只改 env 會 502。所以 `deploy/env.example/kawa.env` 不放這個 key，它只給本機直跑換 port。

## 本機端到端驗證（拋棄式環境）

`cargo test` 只有純函式測試（加上 `repositories/redis.rs` 需要真 Redis 的測試，CI 有 valkey）；「這支端點真的擋住了嗎」得起真服務。前後端整條路徑的回歸優先跑 `web-ui/` 的 `pnpm e2e`（一鍵起全套拋棄式環境，見前端 ARCHITECTURE「工具鏈」）；只驗後端單一端點時手動起：

```bash
# WSL 上 55432 可能落在 Windows 保留 port 範圍，換一個（如 15432）並同步 DATABASE_URL
docker run -d --name verify-pg -e POSTGRES_DB=kawa -e POSTGRES_USER=kawa \
  -e POSTGRES_PASSWORD=verify -p 55432:5432 postgres:18.7-alpine
docker run -d --name verify-valkey -p 6379:6379 valkey/valkey:9.2.2-alpine

# migration 啟動時自動跑；3000 被佔就帶 APP_PORT
DATABASE_URL=postgresql://kawa:verify@127.0.0.1:55432/kawa REDIS_URL=redis://127.0.0.1:6379 \
  JWT_SECRET=$(openssl rand -hex 32) TRUST_CF_HEADER=true \
  UPLOAD_PATH=/tmp/vu TORRENT_PATH=/tmp/vt cargo run
curl -fsS http://127.0.0.1:3000/health

docker rm -f verify-pg verify-valkey   # 用完
```

- admin 身分：往 `users` 塞一筆（bcrypt hash 可用 `docker run --rm python:3-alpine` 裝 bcrypt 生），`INSERT INTO user_roles VALUES (<id>, 4)` 給 super_admin，再 `POST /admin/auth`。member 身分：用同一把 `JWT_SECRET` 自簽 `{sub, role:"member", exp, iat}`。
- **nginx 設定**照 `.github/workflows/deploy.yml` 的 `validate-nginx` job 起。`nginx -t` 只驗語法；要驗語意（例如新 location 讓 server 層 `add_header` 整組失效）必須真的起 nginx curl 看 header —— 後端不通會 502，但 header 照樣看得到。

## 建置與依賴約束

依賴清單見 `README.md`「技術棧」。Docker build 是 `rust:trixie` → `gcr.io/distroless/cc-debian13`（glibc 動態連結，builder 與基底同為 Debian 13；無 shell，`docker exec` 進不去，debug 靠 log）。

- **distroless 只維護最新一版 Debian**（README 清單外的 tag「no longer updated」，debian12 於 2026-09 停建）。dependabot 只升 tag、不會換 Debian 版本，所以 **Debian 14 發佈後一年內**要手動把 builder（`rust:X.Y-<代號>`）與基底一起換，兩者 Debian 版本必須相同（builder 的 glibc 不可比基底新）。

- **Rust 版本釘在 `backend/rust-toolchain.toml`**，`Dockerfile` 的 `FROM rust:X.Y-trixie` 與 `.github/workflows/backend.yml` 的 `toolchain:` 三處同步。升版是主動的事：改三處、跑一次 clippy 修掉新 lint 再 push（浮動 stable 曾在沒改程式的情況下讓 CI 紅燈擋部署）。
- **格式交給 rustfmt 預設值**（CI 跑 `cargo fmt --check`）；刻意對齊的對照表用 `#[rustfmt::skip]`。⚠️ **行尾 `//` 註解的下一行不要接獨立註解行**：rustfmt 會把它當成行尾註解的延續，縮排推到上一行註解的起點（右邊一大片空白）。說明寫在該行上方，或先空一行
- 走 rustls 類 feature，無必要不引入 OpenSSL；**全依賴樹目前零 OpenSSL**（`cargo tree -i openssl` 查無）。
- **`librqbit` 的 `rust-tls` 要留著**：它綁了 `reqwest/rustls-tls` 與 SHA-1 後端（實為 aws-lc-sys），另一邊 `default-tls` 會換成近乎停更的 `crypto-hash` + native-tls，更差。aws-lc-sys 的 RUSTSEC 公告走憑證驗證路徑，這裡只算 SHA-1、不觸發，但版本仍應跟上。aws-lc-sys 0.43 起不需要 cmake（build 找不到 cmake 時再把 apt-get 加回 Dockerfile）。
- **jsonwebtoken** 用 `aws_lc_rs` backend（aws-lc-sys 本來就被 librqbit 拉進來，零新增）、關掉 `use_pem`（只用 HS256）。
- **webauthn**：`webauthn-rs` 與 `webauthn-rs-proto` 必須同版一起升（dependabot 會拆兩個 PR，各自都編不過）。0.6 的 `CredentialID` 是裸 `Vec<u8>`，DB `credential_id` 由 `cred_id_string` 明確 base64url 編碼；`load_user_passkeys` 是 `filter_map(.ok())`，格式壞掉舊 passkey 會靜默消失，由兩支測試釘住。
- **`[profile.release]` 維持不加**（實測過，不要重跑）：baseline 276s / 32.55 MiB / 增量 53s；`lto="thin"` 454s / 33.17 MiB（反而變大）/ 增量 99s；`lto="thin"` + `codegen-units=1` 358s / 28.16 MiB / 增量 142s。體積收益不值得每次 push 多付的編譯時間，而後端瓶頸在 I/O。⚠️ **`panic = "abort"` 永遠不能加**：`CatchPanicLayer` 要靠 unwind，abort 會讓 handler panic 殺掉整個 process。Dockerfile 已 `strip -s`。
- 直接依賴已逐一確認都有用到。**刪 manifest 條目不等於少編 crate**，要看「獨占 crate 數」（例：`tokio-cron-scheduler` 獨占 10 個，見技術債）。

## 政府採購網標案追蹤（gov_tenders）

依 `gov_tender_keywords` 每日抓標案公告（`FetchGovTenders`，UTC 23:00；流程 `services::gov_tenders::sync_and_notify`）。

- 來源：g0v 社群 API `https://pcc-api.openfun.app/api/searchbytitle`（非官方 SLA，job 有重試），每關鍵字抓第 1 頁 100 筆（新到舊，夠涵蓋每日增量）。`ON CONFLICT (filename) DO NOTHING` 去重。
- 通知：`notified_at` 追蹤；**首次執行（表為空）只建存量不寄信**；SMTP 未設定則不標記、下輪補寄；寄失敗也不標記（見「對外呼叫」）；信最多列 50 筆。
- `detail_url` = `https://web.pcc.gov.tw/prkms/tender/common/noticeDate/redirectPublic?ds=<YYYYMMDD>&fn=<filename>.xml`。
- 查詢：`GET /admin/gov_tenders?keyword=&tender_type=&q=`（`gov_tender:read`）、`GET /admin/gov_tenders/types`。解析是純函式（`parse_records`，單筆欄位缺漏只跳過該筆）。

## 不重複到訪統計（visitor stats）

- **採集點 = WS 握手成功**（前台頁載入即連 WS，天然濾掉不跑 JS 的 bot），去重元素 `ip|ua`。best-effort，不阻塞連線。
- **會跑 JS 的爬蟲依 UA 排除**（`utils::user_agent::is_bot`，只影響統計、不擋連線）：Meta 的 `meta-webindexer` 會連 WS 又一直換 IP，2026-12-25 一天就把約 30 個真人灌成 175。偽裝成一般瀏覽器的分不出來；規則要避開手機品牌 Cubot。加上之前的歷史數字仍含爬蟲。
- **計數走 Redis HyperLogLog**：`visitors:<台北日>`，首寫設 40 天 TTL，Redis 不存原始 IP/UA。日界以台北時間為準。
- `AggregateVisitors`（UTC 16:05 = 台北 00:05）把前一台北日 upsert 進 `daily_visitor_stats`。這個 job 不會回頭補，當下失敗那天就永久空洞，所以有重試（HLL key 還在，upsert 重試安全）。
- `GET /admin/stats/visitors?days=30`（`stat:read`）：`today`（即時）+ `last_n_days_unique`（多 key 跨日去重）+ `history`。

## 應用日誌（logs）

`logging.rs` 的 `DbLogLayer` 把 WARN+ 批次落 `logs` 表（50 筆或 500ms flush，保留 14 天）。業務事件走 `admin_audit_logs`，不在此表。

### 兩層門檻：`RUST_LOG` 是天花板，`log_db_level` 在底下調

- **stdout**：`main.rs::default_log_filter()`，未設 `RUST_LOG` 時 release = `info,tower_http=warn`、debug build = 全 debug。**寫在程式裡、不放 `kawa.env`**（那個檔不進版控，生產行為會藏在 review 不到的地方）。`tower_http=warn` 掐掉每請求兩行的 DEBUG，`on_failure`（5xx）仍是 ERROR。
- ⚠️ `dotenvy::dotenv()` **必須在 tracing 初始化之前**，否則 `.env` 裡的 `RUST_LOG` 靜默失效。
- **DB**：`log_db_level`（ERROR / WARN / INFO），值住 `logging.rs` 的 `static DB_LEVEL`，reload 時推過去。⚠️ `EnvFilter` 是全域 filter，被擋掉的 event 到不了 `DbLogLayer`，所以 `log_db_level` 的上限是 stdout 那層；哪天把 stdout 收成 `warn`，後台旋鈕就無聲失效。
- **不開放 DEBUG 落 DB**：debug 裡是 404 與過期 token 的噪音，掃描器打一輪就灌爆 PG。要看 DEBUG 只能調 `RUST_LOG`。
- 用法：要追一段沒有 WARN 的行為時調到 INFO，查完調回 WARN。

### 分級判準：只有「要人看一眼」的才配 WARN

- **WS 收送失敗 → debug**：幾乎全是 `Connection reset without closing handshake`（關分頁、睡眠、NAT），清理照常走完。
- **`AuthError`**（`errors.rs::is_routine_auth`）：`MissingToken` / `TokenExpired` / `InvalidToken` / `InvalidHeader` / `Unauthorized` / `WebauthnChallengeExpired` → debug（token 只有 1 小時，客戶端常態）；`Forbidden` / `ForbiddenAction` / `InvalidCredentials` / `WebauthnFailed` / `UserNotFound` → WARN（帶著身分卻被擋，每筆都值得看，可用 `request_id` 對稽核）。
- **`RequestError`**（`is_routine_request`）：422 / 409 / 507 / 400 / `Rejection` → WARN（使用者回報最多的「存不進去」正是這些）；`NotFound`（掃站、功能關閉、壞掉的 path 參數）、`TooManyRequests` → debug。⚠️ 429 刻意不逐筆記：被擋的請求是連續一整串，逐筆記等於讓攻擊者決定寫入量；`middleware/rate_limit.rs` 只在剛超過（`count == max + 1`）時記一筆 WARN。
- `UpstreamError` / `SystemError` → ERROR。
- **自己記 `AppError` 一律用 `{e:?}`**：它的 Display 只有「資料庫錯誤」「Redis 錯誤」這種分類，sqlx / redis 的真正原因只有 Debug 印得出來。`anyhow::Error` 用 `{e:#}`（整條原因鏈一行）。
- **`logs` 表自己的落地失敗走 `eprintln!`**（`report_dropped` / `flush`）：用 tracing 會遞迴回 `on_event`，而壞掉的正是那條路。

### access log、request_id、panic

- **每個請求一行 INFO**：`TraceLayer::on_response` 記 `status` + `latency_ms`，target `api_server_axum::access`（`logging::ACCESS_TARGET`）。**新 target 一律掛在 crate 名底下**：EnvFilter 是前綴比對，`api_server_axum=info` 自動涵蓋；裸 target 要預設 filter 額外列一段，有人手設 `RUST_LOG` 漏了就整條消失。
- request span 帶 `request_id` / `method` / `path` / `query` / `ip`。ip 一律走 `utils::net::client_ip`（`TRUST_CF_HEADER=true` 時取 `CF-Connecting-IP`，否則 socket 位址；限流與到訪統計共用）。**query 進 log 前先過 `utils::redact::redact_query`**（`/ws?ticket=`、OAuth `?code=` 都是憑證）。
- **`request_id` 是查線上問題的主入口**：`DbLogLayer::on_new_span` 把 span field 存進 extensions、`on_event` 由內而外併回來（tracing 不會自己保留 span field，少這步 DB 裡的 log 就對不到請求）。`request_id` 是獨立欄位 + partial index，其餘進 `fields jsonb`。
- **錯誤細節在 `fields->>'self'`**，不在 `message`（`tracing::error!(?self, "...")` 的 message 只是固定字串），所以 `?q=` 同時掃 `message` 與 `fields::text`。單一 field 截斷在 2000 字。
- 一個 5xx 通常落 3 筆同 `request_id`：來源處的 error + `errors.rs` 的那筆（帶 `self`）+ `tower_http` 的 `response failed`。
- **所有 panic → 一筆 ERROR**：`main.rs::install_panic_hook` 包住預設 hook（裸 `tokio::spawn` 的 panic 也接得到）。handler panic 另由 `CatchPanicLayer` + `errors.rs::handle_panic` 回 500（掛在 TraceLayer 內層，span 與 request_id 還在），所以會有兩筆。hook 內有 thread-local 遞迴防護（`DbLogLayer` 自己 panic 時不再走 tracing）。
- **批次寫入器死掉會被喊出來**（`batch_writer::supervise`，用 `eprintln!`，因為 tracing 那條路已經斷了）。正常關機不會印。
- 排程 job 的 panic 由 `scheduler.rs` 把 `job.run` 包進自己的 `tokio::spawn` 再 await 接住，記 ERROR；防重疊 guard 在 unwind 時正常 drop，不會卡死後續觸發。
- **查詢**：`GET /admin/logs`（`log:read`）吃 `level`（逗號多值）/ `q` / `target` / `request_id` / `from` / `to` + 分頁；`GET /admin/logs/request/{id}` 回該請求完整軌跡（時間正序、上限 500、不分頁）。`q` / `target` 沒索引，量大先用 `from` / `to` 收範圍。篩選條件是 `repositories/logs.rs::LOG_FILTER` 一份，**`get_logs` 與 `count_logs` 的 bind 順序必須一致**。

- **`target = web_server` 的列不是 backend 寫的**：`deploy/scripts/patrol.py` 每 5 分鐘把 web-server 的 stderr 搬進 `logs`（一律 WARN、沒有 `request_id`）。改 `logs` 的欄位要一起看那支腳本。

### 從本機查 production log：`scripts/kawa-logs`

python3 stdlib，走 HTTPS 打 `api.kawa.homes`，子命令 `rid` / `errors` / `logs` / `metrics` / `audit`，輸出 JSONL。設定檔 `~/.config/kawa/config`（不進 repo，600），token 快取 `~/.cache/kawa/token`、401 自動重登。

- 身分是後台的 **`log_reader` 帳號**，只有 `log:read` / `metric:read` / `audit:read`。刻意不做 API key 機制：既有 RBAC 已足夠，撤銷就停帳號或取消勾選。
- ⚠️ **Cloudflare 會把 `Python-urllib` 預設 UA 擋成 403 + body `error code: 1010`**（沒到 backend，長得跟權限不足一樣），CLI 必須自帶 UA。這個網域上看到 403，先看 body 是不是 1010。
- ⚠️ **每次查詢都會在 `admin_audit_logs` 留一筆**（admin 不分讀寫都記），別寫成高頻輪詢。
- API 也打不通時只能上 VPS `docker exec database psql`（backend 是 distroless，只能 `docker logs backend`）。
- 後台 `/admin/logs` 每列可展開看 `request_id` 與 `fields`（`self` 排第一），並可按「整條軌跡」。

## 飲食紀錄（food_log）

`/member/food_log`：吃了什麼、在哪買、花多少、評分與心得。重點是金額與日記，**不記熱量**（要加就補可空的 `kcal` 欄）。

- 兩張表：`food_log_entries`（一筆一品項；`meal` 有 CHECK；`amount` 是**該行總價**、可 NULL = 點數兌換 / 請客）與 `food_log_days`（當天非飲食備註，PK `(member_id, day)`，PUT 空白 = 刪除）。日期一律台北日。
- **刻意沒有食物目錄表**：`GET /suggestions` 直接對近 365 天紀錄依 `(store, item)` 聚合，帶最近一次的數量 / 金額與各餐別次數（前端切餐別自己重排）。打錯字的品項改那筆紀錄就從選項消失。`store` NULL 自成一組（JOIN 用 `IS NOT DISTINCT FROM`）。
- **餐別順序只有一份** `Meal::ALL`，SQL 用 `array_position($n::text[], meal)` 綁這份排序；前端 `food-log/model.ts` 的 `MEALS` 是同順序的顯示用複本。
- 驗證是純函式（`structs/food_log.rs`，附測）：日期 2000-01-01 ～ 台北今日、長度以**字元**計（中文用 `len()` 會把上限砍成三分之一）、`GET /days` 最多 92 天。
- 統計 `GET /stats?days=`：一支回齊（`try_join!` 六支聚合）。口徑：**「沒記」≠「沒吃」**，日均一律除有紀錄的天數；`amount` NULL 不進金額但照算次數；店家次數 = `COUNT(DISTINCT (eaten_on, meal))`；上月同期 = 上月 1 日到上月的今天（沒那天就到月底）。
- 走 `with_member_auth`，寫入進稽核（只記 path / query，心得內容不會進稽核表）。
- 被砍掉的記帳本是因為**太少使用**，所以輸入以「吃過的點一下就記好」為主；別把它做回表單為主的記帳 UI。

## 操作稽核（admin_audit_logs）

`middleware/audit.rs` 掛在 `with_auth` / `with_member_auth` **內層**，讀已驗證的身分 extension，保留 180 天。查詢 `GET /admin/audit_logs`（`audit:read`，可篩 `actor` / `actor_type`；`writes_only=true` 只列寫入，並排除後台自動打的 `/admin/auth/refresh` —— 續期照樣記錄，只在查詢時濾掉）。

- **admin 不分讀寫、GET 也記**（「誰查了會員個資」本身就要稽核）。唯一例外 `GET /admin/auth/me`（後台每換一頁都打它確認 session，會把真正的操作洗掉）；要加例外就加在 `should_skip`（有測試）。
- **member 只記非 GET**（讀自己的資料是常態，全記等於存瀏覽軌跡）。`actor_type` 區分身分；`actor` 對 admin 是顯示名、對 member 是 `member#{id}`（不為稽核在請求路徑多打一次 DB）。
- `vocab` 刻意不掛（每答一題一個 POST，稽核價值近零而量最大）。
- **請求路徑不碰 DB**：middleware 只 `try_send` 一個 `AuditEntry`，`services/audit_logs.rs::audit_writer` 批次寫（UNNEST 一次 INSERT）。節奏與 `log_writer` 共用 `batch_writer.rs`（容量 1000 / 50 筆 / 500ms，常數一份）。稽核不需要即時可見，不該跟真正的查詢搶 20 條 PG 連線。
- 佇列滿只記 debug 並丟棄（每丟一筆記 WARN 等於用寫 DB 來反應 DB 跟不上）；寫入器被關閉才 ERROR。
- ⚠️ **`request_id` 必須在 middleware 內取**（task-local，離開請求的 task 就讀不到）。
- SQL 全在 `repositories/audit_logs.rs`，middleware 不寫 SQL。
- ⚠️ **登入端點不在稽核範圍**（登入時還沒有身分 extension）。「誰從哪個 IP 登入成功 / 失敗」由 `routes/auth.rs` 自己記 log：失敗 WARN、成功 INFO。**密碼不進 log，帳號名進**。

## 對外呼叫

**唯一入口 `utils::reqwest::send_checked(builder)`**：呼叫端用 `RequestBuilder` 組請求，`send_checked` 負責重試與非 2xx 轉錯誤（要依狀態碼 / body 改判錯誤種類的用 `send_checked_or(builder, classify)`）；要 JSON 再過 `read_json`；自己解析回應的（採購網、sukebei RSS）失敗時用 `upstream_error(摘要, body)`。`clippy.toml` 禁用 `RequestBuilder::send`，唯一例外是同檔私有的 `send_retrying`。

- **上游失敗一律 `AppError::UpstreamError`（502）**：連不上、非 2xx、回應解析失敗。Display 只有 `host/path 回 503` 這種摘要（不含 query 與 body，會出站）；回應開頭 200 字在 source 裡，只隨 `{:?}` 進 log —— **印 `AppError` 一律用 `{:?}`**。
- **例外：OAuth code 無效是 401 + WARN，不是 502 + ERROR**（`services/oauth.rs` 的 `invalid_code_error`）：Google / LINE 的 400 `invalid_grant`、GitHub 的 200 `bad_verification_code` 是請求端帶來的假 / 過期 / 已換過的 code，記「OAuth code 無效」。`invalid_client`、`redirect_uri_mismatch` 這類我方設定錯照舊 502 + ERROR。
- **`InvalidContent`（400）只代表請求內容不對、或上游明確給了不可用的資料**。別把傳輸層失敗塞進去。
- **只重試 `is_connect()`**（DNS、TCP connect、connect 逾時），4 次、退避 250 / 500 / 1000ms。整體 30 秒逾時**不重試**：請求可能已送達（OAuth code 只能換一次）。connect 階段由 client 的 `connect_timeout(3s)` 收斂（reqwest 的 connect 逾時在 connector 內產生，算 `is_connect()`）。
- 為什麼要重試：這台機器偶發單發的 connect / DNS 失敗（Docker 內嵌 DNS 回 AAAA-only、或解析整個失敗），**重新 resolve 就通**；不重試的話一次抖動就讓會員登入 502、或讓排程掉到 job 層退避半小時到一小時。成因與證據見 `deploy/INCIDENTS.md`，部署側的修法（`dns_opt`）見 `deploy/README.md`。
- ⚠️ **放寬重試次數或 `connect_timeout` 前先算登入路徑**：每支最壞 4 × 3s + 1.75s，GitHub 登入序列 3 支合計約 41 秒，要留在 60 秒 request timeout 內。
- 重試前記一筆 WARN（字串「對外請求暫時性失敗」是 `deploy/README.md` 的監控條件，別改），用 `error_chain` 印整條 source chain（errno 在底下）。
- **OAuth exchange 各步耗時由 `services/oauth.rs` 的 `ExchangeTimer` 記**（state / token / userinfo / db / tokens）：總耗時 ≥ 3 秒記「OAuth exchange 偏慢」，呼叫端中途斷線（handler 被 drop）記「OAuth exchange 中途被取消」，兩者都附各步毫秒數與卡住的那一步。**記錄放在 `Drop`**：handler 被 drop 時函式結尾不會執行，`TraceLayer::on_response` 也不會記，寫在結尾等於什麼都沒有。正常的 0.2～0.3 秒不記。
- **寄信**（`services/email.rs`）同樣的形狀：往 source chain 找 `io::Error` 的連線類 kind 才重試；**信一旦進了 SMTP 對話就不重試**（重送會寄兩次）。transport 依憑證快取並開 lettre `pool`（兩者缺一都等於每封信重新握手）。
- ⚠️ **寄信失敗一律不標記已通知**：`mark_notified` 只能放在寄送 `Ok` 之後，否則那筆通知永久遺失。目前用到的是標案通知。

## 系統指標（system metrics）

`CollectSystemMetrics` 每分鐘一筆（流程 `services::system_metrics::record`，保留 90 天）；`GET /admin/metrics?hours=`（`metric:read`，clamp 1–168）。

- **回傳前依範圍分桶**（`bucket_seconds`，目標 ~720 點，SQL `date_bin`）；12 小時內 = 原始資料。**桶內取 `max` 不取 `avg`**：這頁是拿來找尖峰的。`created_at` 是桶起點，回應不帶桶寬，前端由相鄰點間隔推回（`metrics-view.tsx` 的 `bucketMs`）—— 改桶寬邏輯要留意這個隱性契約。
- ⚠️ `get_recent` 的 `GROUP BY` / `ORDER BY` 用**輸出欄位序號**（別名 `created_at` 與來源欄位同名，PG 會選輸入欄位 = 沒分桶）。**SELECT 加欄位要同步改那兩個數字**。
- **CPU = 本輪與上一輪 `/proc/stat` 累計值相減**（整分鐘平均），基準存 `AppState.cpu_times`，無論這輪落不落地都要存回；第一輪沒有基準整筆跳過。⚠️ **不要改回「當場 sleep 幾百毫秒取兩次」**：窗口固定落在 cron 秒 0，正好是其他每分鐘 job 打 DB 的瞬間，曾讓這頁顯示 34% 而實際平均 3%。
- **steal 不算進 `cpu_pct`**，另存 `cpu_steal_pct`（混在一起分不出「自己在忙」與「vCPU 被鄰居搶」）。steal 與 irq 都不進 load，所以「CPU% 高但 load ≈ 0」先懷疑量測。`guest` / `guest_nice` 不加進 total（kernel 已併入 user / nice）。
- **swap** 存 `swap_used_mb` / `swap_total_mb`；兩欄都 0 = 沒開 swap 或加欄位前的資料，前端就不畫。
- **各容器用量在 `container_metrics`，寫入者是主機上的 `deploy/scripts/patrol.py`（每 5 分鐘直接寫 PG），backend 只讀與清理**（`GET /admin/metrics/containers`，保留 90 天）。backend 看不到其他容器的 cgroup，給它 docker socket 等同給 root。⚠️ **改這張表的欄位要同步改腳本的 `CONTAINER_COLUMNS`**，沒有編譯器會提醒。桶寬是 5 分鐘的整數倍（`bucket_seconds`），改巡檢頻率要一起改。

## 單字闖關（vocab）

member 端單字生存模式，**多語言**（`words.language`：en / ja）。`/member/vocab`：`POST /runs`（body 帶 `language`，缺省 en）、`POST /runs/{id}/answer`（帶題號 `number`：重送上一題回原本的回應、不再判分，其他題號 409）、`POST /runs/{id}/finish`（所有模式都可主動結算，不會比玩到命用完拿得多）、`GET /me?language=`。

- 進行中對局存 Redis `vocab:run:{id}`（TTL 30 分，**正解只在 server 端**），結束落地 `vocab_runs` + 發 `member_vocab_exp`（**經驗分語言**；`members.exp` 已凍結待清理）。等級曲線 `100×(n-1)^1.5` 是 `services/vocab/engine.rs` 的純函式。學習進度逐題 upsert `member_word_stats`。
- **RunState 是從 Redis 反序列化的外部狀態**：新欄位一律 `#[serde(default)]`（上線當下的舊局才不會炸），壞狀態回錯誤不 panic。
- **週期排行榜** `GET /member/vocab/leaderboard?language=&period=weekly|monthly`：週期內 exp 總和 top 20，複習局不計，同分先達成在前，台北週界（`period_start`）。直接 SQL 聚合 `vocab_runs`（索引 `(language, ended_at)`），無 snapshot 表；要做歷史榜 / 結算獎勵時再加。

**⚠️ 多語言鐵律：`repositories/vocab/` 所有「依條件篩選」words / vocab_runs 的查詢都必須帶 language**（漏了複習池、干擾項、個人最佳全會混語言）。例外是主鍵定位的查詢（`word_by_id` / `count_mastered_among` / `admin_word_language` / `admin_update_word`）；但 `count_mastered_among` 的 id 來源必須是已濾過 language 的清單。最容易漏的是 fallback 查詢（`random_word` 主查詢與回退兩段都要帶）。難度窗口依 RunState 的 `diff_min/diff_max` clamp。

**日文**：讀音比對 `services/vocab_ja.rs::normalize_reading`（NFKC → 平假名，長音符保留；吃羅馬字 / 平假名 / 片假名），與 `accepted_readings` 任一正規化後完全比對。`QuestionDto` 不下發 reading（讀音是潛在正解），答後才回。

**題型**：`choice`（看字選意思）/ `spelling`（看意思打字）/ `reading`（日文限定，看漢字選讀音 —— 對中文母語者「看字選意思」近乎送分）/ `reverse`（英文限定，看中文選英文字）。比例由 `engine.rs::pick_kind` 決定（前 5 題不出拼字，之後 30%，第 20 題起 40%；專屬題型另有比例）。
- 反向題干擾字取拼法相近的字，**剔除意思重疊的**（`meanings_overlap`，否則 economic / economical 會兩個正解），不足用同詞性補，還不滿退回 choice。
- 讀音題選項 = 2 個假讀音（`reading_variants`：濁音 / 長音 / 促音 / 拗音變形，只動漢字那段）+ 1 個相近的真讀音，補不滿退回 choice。**避開第二正解**（`accepted_readings` 不完整，假讀音可能剛好合法）：單一漢字詞不做「拿掉長音」、接頭 / 接尾詞不出讀音題。
- 干擾意思同詞性優先。有命模式每連對 10 題回一條命（上限 3、**每局最多回 2 次**：不設上限的話準確率 97% 平均要答 549 題，等於打不完）。讀音 / 反向題經驗 ×1.25。

**每日挑戰**（`mode = daily`）：全站當天同一組 20 題，無命，照常發經驗、計入週期榜。
- 種子 `daily_seed = "{台北日期}:{語言}"`：抽字走 SQL `ORDER BY md5(id::text || seed)`，題型走 `daily_roll`。**`daily_roll` 用自寫 FNV-1a，不用 std hasher**（不保證跨版本穩定，換 Rust 版本會讓同一天前後兩批人題目不同）。
- **會員一天一局**：開局的**最後一步**（題目與對局都存好之後）`cache_set_nx` 鎖 `vocab:daily:{lang}:{date}:{mid}`（TTL 2 天；先上鎖的話中途失敗會害會員當天不能玩），開了不打也算，第二次回 409 —— 擋「先偷看題目再重開」。訪客不擋（不進榜）。
- 當日榜 `GET /member/vocab/daily?language=`：`correct_count DESC, 用時 ASC`，以 `started_at >= day_start` 歸日（跨午夜算開局那天，與鎖一致）。

**道具 / 快答 / 錯字回頭**（道具與錯字回頭只在 survival / timed / timed_survival，`RunMode::has_extras`；快答加成所有計分模式都有）：
- 道具：開局 1、上限 3、連對每 5 題 +1。`POST /runs/{id}/assist` `{kind: fifty|skip}`：fifty 刪兩個錯誤選項（該題經驗減半，拼字題不收）、skip 換一題不斷 combo；沒道具 422。
- 快答：答對且在窗口內（點選 4 秒、拼字 8 秒，+1 秒網路寬限）加基礎分一半。計時起點 = 產生下一題的時間 **+ 前端答後回饋停留秒數**。⚠️ **`FEEDBACK_SECS_CORRECT` / `FEEDBACK_SECS_WRONG` 與前端 `vocab/config.ts` 的 `FEEDBACK_MS_*` 是契約，改一邊必須同步**。只加不扣，作弊空間只是「比真人快」，不值得防。
- 錯字回頭：答錯的字 4–6 題後優先再出（`QuestionDto.revenge = true`），答對加基礎分一半；再答錯不重排。

**題庫與後台**：題庫擴充不改程式碼（英文 `scripts/add_vocab_words.py`（SOP 在本機 `docs/2026-07-08-vocab-word-seeding.md`）、日文 `scripts/import_jmdict_ja.py`，讀音 / 詞性取 JMdict 權威值，CC BY-SA 4.0 前端已標註）。後台 `/admin/vocab`（`vocab:read` / `vocab:update`）：`GET /words`（篩選、`sort=wrong` 錯最多優先）、`PUT /words/{id}`（改釋義 / 讀音 / 難度 / 上下架；**表記與語言不可改**，日文更新驗讀音非空並把主讀音補進 `accepted_readings`）。批量仍走 migration。

## CORS

來源讀 `app_settings.cors_allowed_origins`（逗號分隔，**重啟生效**，驗證擋 `*`），預設 `https://kawa.homes`。不開 `allow_credentials`；method：GET / POST / PUT / DELETE / PATCH；allow headers：Authorization / Content-Type；expose：`x-request-id`。

## 待處理 / 已知技術債

只列**還沒處理**的項目，做完就刪掉（過程寫在 commit message，不留在這裡）。

- **兩人棋桌框架零測試**：`games/common/service.rs` 約 570 行，5 個棋類共用，一個 bug = 5 個遊戲一起壞。多人房的 `common/room.rs` 已有 `room/tests.rs`（斷線接回、再來一局、邀請碼、重啟保局），可照同樣做法補。IO 已用 `outbox: Vec<(SocketAddr, String)>` 隔開，測試不需要真 WS。
- **其他測試空缺**：`services/vocab/engine.rs` 的 `resolve_duration_minutes`。
- **`tokio-cron-scheduler` 可換成自寫排程，省 10 個獨占 crate**：6 個 job 的 cron 秒數全是 0、形狀只有三種（每分鐘 / 每小時 `:mm` / 每日 UTC `hh:mm`），next-fire 可以變成可單測的純函式。**沒做的理由**：失敗形式是「某個 job 靜默不跑」，單元測試證明不了準時觸發（要本機實跑 + 上線觀察一天）。搬時三件語意不能掉：`tokio::spawn(...).await` 接 panic、功能開關每次觸發時檢查、防重疊跳過時記 WARN。
- `repositories/redis.rs` 的 `legacy_member_refresh_key`（舊格式 `member:refresh:{member_id}`，值是 jti）只為了不把改版前登入的會員登出；refresh token 效期 30 天，**改版上線滿 30 天後可整段刪掉**。
- migration 命名有兩套：多數是手寫整點時間戳（`HHMMSS = 000000`），`20260710155453_vocab_seed_ja_pilot` / `20260710162925_vocab_seed_ja_n5n4` 是 `sqlx migrate add` 生成的秒級時間戳。排序無害；新 migration 照手寫整點格式。
- `migrations/20260713000000_logs_retention.up.sql` 的註解引用已改名的 `jobs/cleanup_logs.rs`。**不能改**：已套用 migration 的內容（含註解）動了 checksum 就起不來。

## 已查證不是問題 / 刻意如此（別再動）

- **sqlx 刻意全走 runtime query，不上 `query!` 巨集 / offline 模式**。理由：
  1. 新寫或修改的查詢在本機打那支端點就會炸，git 歷史沒有任何「SQL 打錯上線才修」的紀錄；
  2. 約兩成查詢用 `format!` 組 `{XXX_FILTER}` / `{COLUMNS}` 常數，巨集只吃字面字串，要檢查就得把常數攤平成多份 —— 正好違反「count 與 list 共用同一個 FILTER 常數」那條規則；
  3. 代價是上百支查詢大改 + 每次改 SQL 都要起 PG 跑 `cargo sqlx prepare` + CI 加 PG、Dockerfile 開 `SQLX_OFFLINE`。
  剩下的真實風險是「改 migration 弄壞沒動到的查詢」，由下面那條規則擋。
- **改了 migration（尤其欄位改名 / 改型別 / 改 NULL 約束）要跑 `pnpm e2e`**（`web-ui/`）：它起真後端跑完全部 migration、灌 seed、用 Playwright 實際點頁面，e2e 涵蓋到的功能背後的 SQL 都在真 schema 上執行過，就是回歸檢查。改欄位名前也先 `grep -rn '欄位名' src/repositories` 一遍。後台各頁的**讀取**都會開過一次（`smoke.e2e.ts`），但**沒涵蓋的寫入**（標案關鍵字與抓取、torrent 的新增與下載流程、建立管理員與編輯角色、排程 job）要自己打一次對應端點。

- **公開無 JWT 的 `tools` 是刻意的**，Redis 限流（20 req/60s per IP）。排班（`/roster`）2026-12 已改成前端計算、端點刪除（見 `web-ui/ARCHITECTURE.md`「排班」）
- `AppStateInner` 封裝零違反；sync 鎖跨 `.await` 零違反（clippy 守著）；Redis TTL 不會漏（`cache_set` 的 `ttl_secs` 是必填參數）；handler 內零 inline SQL；job 註冊四處全對；migration up/down 全成對。
- `blog_comments::count_by_blog` 只有單一等值條件，**刻意不抽 FILTER 常數**（抽了更難讀）。
- avalon / farm 私有的 `msg` / `err1` 是一行委派 `room::msg::<K>` 的 turbofish 縮寫，不是重複邏輯；2 人框架 `illegal_move` 的兩處 inline 型別不是 `error`，不併。
