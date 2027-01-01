# deploy — kawa.homes VPS 部署編排

單機 VPS（1 核 1G，Debian 13）上的 docker compose 全站編排：compose 集中單檔、nginx 目錄掛載、
秘密值與持久資料移出設定樹（`/srv/kawa/`）。

> 本檔只放現行規則、理由與操作步驟。事件經過、被推翻的歸因、舊量測見 `INCIDENTS.md` 與 `git log -S`。

## 服務

| 服務 | Image | 說明 |
|------|-------|------|
| nginx | nginx | 反向代理（`kawa.homes` → web-server、`api.kawa.homes` → backend，舊名 `axum.kawa.homes` 為 alias；api vhost 的 `/uploads/` 一律 301 到 media）＋ `media.kawa.homes` 直出上傳圖片（唯讀掛 `/srv/kawa/uploads`） |
| certbot | certbot/dns-cloudflare | Let's Encrypt wildcard 憑證自動 renew（DNS-01） |
| database | postgres 18 | 資料庫 |
| valkey | valkey/valkey | Cache（Redis 相容）。RDB 快照落在 `/srv/kawa/valkey`，見下節 |
| backend | kawagami77/api-server:latest | Rust/Axum 後端 |
| web-server | kawagami77/web-server:latest | 前端（Rust 伺服器） |

第三方 image 釘確切版本（以 compose 為準），dependabot（`docker-compose`）每週一個 image 一個 PR。merge 後 deploy-env
只重建那個服務，所以**挑時間合**：valkey = 重啟幾秒（不登出）、postgres 小版本 = 重啟約 10 秒、nginx / certbot 無感。
postgres 大版本不會開 PR，照「PG 大版本升級」手動做。
dependabot 只升 compose 那份，**合 valkey / postgres 的 PR 時要手動同步寫死的版本**：`.github/workflows/backend.yml` 的 valkey service、
`backend/src/repositories/redis.rs` 與 `backend/ARCHITECTURE.md` 的本機指令、本檔「還原演練」（`git grep -nE 'postgres:18\.|valkey:9\.'` 找）。
`web-ui/e2e/run.sh` 直接讀 compose，不用改。
備份用的 `rclone/rclone` 不在 compose，dependabot 看不到，要自己升：`scripts/backup.sh` 與本檔「從備份還原」一起改（`git grep -n 'rclone/rclone:'` 找）。

## 邊界原則

```
~/kawa-deploy/     ← 本目錄的 rsync 快照。CI 每次部署整個覆蓋（--delete），
                      在 VPS 上直接改 = 下次部署被無聲蓋掉。要改就改 repo。
/srv/kawa/         ← 秘密值 + 持久資料。部署永遠不碰。
├── env/           ← kawa.env（全站唯一 env 檔，backend/web-server/database 共用，chmod 600）
│                     + cloudflare.ini（certbot 用，格式限制沒法併）
│                     + backup.env（異地備份用，容器不吃）。範例見 env.example/
├── uploads/       ← 後端上傳檔案
├── torrents/      ← torrent 下載檔案
├── dbdata/        ← postgres 資料（PG 18 佈局：實際 cluster 在 dbdata/18/docker/）
├── valkey/        ← valkey 的 dump.rdb（session、限流等暫時資料；不進 B2 備份）
└── last-backup    ← 空檔，時間 = 上次異地備份成功（backup.sh 寫、patrol.py 讀）
```

**改 kawa.env 任何一行 = 下次 `up -d` 重建 database / backend / web-server / nginx**（compose 把 env_file 內容算進設定比對）。
要當成一次完整部署安排，不是「只改個設定」。

**valkey 用 RDB 快照持久化到 `/srv/kawa/valkey`**：image 預設存檔點 `save 3600 1 300 100 60 10000`，
收到 SIGTERM 時再寫一次。所以 `docker compose restart valkey`、整機重開（含 unattended-upgrades 自動重開）、
升 valkey image、改 networks / logging 造成的 recreate **都不會登出任何人**，只有重建那幾秒認證類請求會失敗。

> 2026-12-21 之前沒掛 volume，dump.rdb 在容器可寫層：restart / 重開機會保留，recreate 就沒了。
> 當時文件寫「無持久化」是錯的（`CONFIG GET save` 一查就知道）。

不開 AOF：被 kill -9 / OOM-kill 時只丟最後一次快照之後的變動，對 session 無所謂。

資料真的沒了（刪掉 `/srv/kawa/valkey`、dump 損毀、kill -9 遺失的那段）時的影響：

- **全部會員被登出**：member refresh token（TTL 30 天）在 valkey。
- **後台立刻被登出**：admin session（hash `user:login:{id}`、欄位 = session id，TTL 1h）是 `middleware::auth` 每個請求都查的唯一判斷，
  `/admin/auth/refresh` 本身也在認證牆後，key 沒了下一個請求就 401。
- 中斷但不登出：單字闖關 run（30m）、passkey challenge（5m）、oauth state（5m）、ws ticket（30s），重來即可。
- 單字每日挑戰的「今天開過局」鎖（`vocab:daily:*`）消失：當天已玩過的會員可以再開一局。
- **永久誤差**：當天的不重複訪客 HyperLogLog（`visitors:{日期}`）沒了，台北 00:05 的 `aggregate_visitors`
  只會寫入重啟後累積的數字，那天永久偏低；後台「近 N 天不重複」會整段歸零重新累積。已落地 DB 的歷史不受影響。
- 無感：身分 / 權限快取（1h），會自動回頭查 DB；限流計數（`rate_limit:*`）歸零。

要刻意清空（例如懷疑 session 外流、要全站強制登出）：`docker compose stop valkey`、刪掉 `/srv/kawa/valkey/dump.rdb`、
`docker compose up -d valkey`。只 restart 不刪檔的話，關閉時會把現有資料寫回去，等於沒清。
valkey 刻意不吃 kawa.env，所以改 env 的部署不會重建它。

## 網路分層

compose 定義兩個網路，**backend 是唯一兩邊都在的服務**：

| 網路 | 成員 | 對外網路 |
|---|---|---|
| `edge` | nginx、web-server、backend | 有 |
| `data` | backend、database、valkey | 無（`internal: true`） |

certbot 不列 networks，留在 compose 的 default 網路，跟其他服務都不相通。

- **為什麼拆**：web-server 直接面對訪客，且因為共用 `kawa.env`，容器環境裡有 `JWT_SECRET`（程式不讀）；若又連得到沒密碼的 valkey，被打穿時能自己塞 admin session 或改身分快取（含權限清單），等於拿下後台全權。web-server 只打 backend API，不需要資料層。
- **新服務放哪層**：要連 DB / valkey 才進 `data`；要對外連線或被 nginx 代理才進 `edge`。
- ⚠ 改任何服務的 `networks` 都會 recreate 它（valkey 資料在 `/srv/kawa/valkey`，recreate 不登出）。
- 驗證：`docker exec web-server getent hosts valkey` 應該沒有輸出（名稱解析不到）；backend 的對外連線看 `scripts/kawa-logs logs -q "對外請求暫時性失敗"` 沒有暴增。

## 日誌 rotation

json-file 預設沒有上限。compose 用三個 anchor 依產量分級：

| 額度 | 服務 | 上限 |
|---|---|---|
| `x-logging-heavy` | nginx | 20m × 5 |
| `x-logging-normal` | backend / web-server | 10m × 3 |
| `x-logging-quiet` | database / valkey / certbot | 10m × 2 |

這裡限制的是 `docker logs` 能回看多久。backend 是 distroless、`exec` 進不去，**INFO 只存在 `docker logs`**，
所以額度不開太小。`/admin` 觀測頁的日誌在 PG `logs` 表（保留 14 天）：backend 的由 `DbLogLayer` 寫（WARN+），web-server 的由巡檢腳本搬。

⚠ `logging:` 只在建立容器時生效：改額度會讓那些服務 recreate。查佔用：
`sudo du -sh /var/lib/docker/containers/*/*-json.log | sort -h | tail`

## CI 部署（日常）

三條 workflow 的部署 job 都呼叫 `.github/workflows/_deploy.yml`（同一份 SSH 腳本、共用 `concurrency: vps-deploy` 排隊不撞車；`queue: max` 不可拿掉，預設只留一個在等、其餘會被取消）。只改 `.md` 不觸發：

- 改 `deploy/**` → `deploy.yml`（`sync_config: true`）：scp 到 staging → **先驗**：`compose config`、`compose pull --policy missing`
  （只拉本機沒有的 tag，例如 dependabot 剛升的版本；拉不到就停）、一次性容器用 compose 釘的同一版 nginx 對 staging 跑 `nginx -t` → 都過才 rsync 覆蓋 `~/kawa-deploy` → `compose up -d` → `nginx -s reload`，再查 nginx log 有沒有 `[emerg]`
  → 冒煙檢查（`https://api.kawa.homes/health` 與 `https://kawa.homes/zh-TW`）→ 通過才 `docker image prune --all`（沒有容器在用的全清，含升版後的舊 tag 與備份用的 rclone，後者下次備份自動重拉）。驗證沒過時 `~/kawa-deploy` 一個字都不會動。
- 改 `backend/**` / `web-ui/**`、`web-server/**` → 各自 build image 後 `pull`（重試 3 次）→ `compose up -d` → 冒煙檢查
  （backend 打 `api.kawa.homes/health`、web-server 打 `kawa.homes/zh-TW`）。**不用 reload nginx**，見下節。
  web-server 在 push image 前另外先在 runner 跑 `web-server/scripts/smoke-test.sh`（主要頁面 200、頁面引用的檔案都在），沒過就不 push 也不部署。
- test 與 build 並行、deploy 才 `needs: [test, build]`：**測試沒過不部署，但 image 照樣推上 Docker Hub**，
  `:latest` 可能指向沒過測試的 commit。手動 pull `:latest` 前先看 CI。回滾用 `:<sha>` tag。

### 退回前端

改 `deploy/docker-compose.yml` 裡 `web-server` 服務的 `image`，commit 後 push，CI 會拉該 image 並重啟前端。還原那個 commit 就回到目前版本。

| 退回到 | image |
|---|---|
| 某一版 Rust 前端（2026-12-25 改名後） | `kawagami77/web-server:<commit sha>` |
| 某一版 Rust 前端（改名前，當時叫 rust-frontend） | `kawagami77/rust-frontend:<commit sha>` |
| Next.js 最後一版（2026-12-25） | `kawagami77/my-next-blog:850650908b9913dbad8a5e846e482f504f9c0dda` |

- repo 裡已經沒有 Next.js 的程式碼，那個 image 不能再改、只能整個拿來用；Docker Hub 上的這個 tag 與 `kawagami77/rust-frontend` **不要刪**。
- 它跟當時的後端 API 相容，之後後端 API 有不相容的改動就不能退回了。env 仍在 `kawa.env`（`JWT_SECRET`、`API_URL` 等），不用另外設。
- 退回期間 push `web-ui/**` 或 `web-server/**` 會照常建新 image，但不會換掉 compose 指定的版本。

### 換 image 不必 reload nginx（upstream `resolve`）

`conf.d/02-proxy.conf` 的 upstream 用 `zone` + `server backend:3000 resolve`，搭配 `resolver 127.0.0.11 valid=5s`：
nginx 每 5 秒重新解析內網名稱，容器 recreate 換 IP 後自動跟上。代價是 recreate 後最多 5 秒還打舊 IP → 502，冒煙檢查有重試。
需要 nginx ≥ 1.27.3（開源版從這版起有 `resolve`）。

### nginx 設定是整個目錄掛載，改完 reload 就生效

`deploy/nginx/` 整個掛到容器的 `/etc/nginx/kawa`，以 `nginx -c /etc/nginx/kawa/nginx.conf` 啟動；image 內建的
`/etc/nginx/nginx.conf` 與 `conf.d/default.conf` 不會被載入。目錄掛載下 rsync 換檔，容器立刻看得到，`nginx.conf` 和 `conf.d/` 一樣 reload 即可。

⚠ **手動操作一律帶 `-c`**：

```bash
docker compose exec -T nginx nginx -c /etc/nginx/kawa/nginx.conf -t
docker compose exec -T nginx nginx -c /etc/nginx/kawa/nginx.conf -s reload
```

⚠ **`-t` 通過、reload 回 0，不代表新設定生效**：`limit_req_zone` 的 zone 名不變卻換了 key 變數，master 會記一筆 `[emerg]`
然後繼續跑舊設定。CI 會查 log 擋下；手動 reload 後自己看 `docker logs --since 1m nginx`。解法是連 zone 名一起換，或重建 nginx 容器。

不要改回單檔掛載 `./nginx/nginx.conf:/etc/nginx/nginx.conf`：單檔 bind mount 綁 inode，rsync 寫暫存檔再 rename 後
執行中的容器看不到新檔，只能 recreate，而且只 reload 會新舊混用、錯誤訊息指向錯的地方（`INCIDENTS.md`）。

### `docker ps` 的 IMAGE 欄顯示一串 ID —— 通常不是部署失敗

containerd image store 的 image ID 由 manifest 算。只改文件的 push 會產出內容相同、manifest 中繼資料不同的 image，
pull 下來是新 ID；compose 判斷內容沒變不重建，`docker ps` 只好用 ID 顯示舊的。確認：

```bash
docker image inspect <ps 上的 ID> --format '{{json .RootFS.Layers}}' | sha256sum
docker image inspect kawagami77/web-server:latest --format '{{json .RootFS.Layers}}' | sha256sum
```

兩個一樣就不用處理；不一樣才 `docker compose up -d --force-recreate <服務>`。

## nginx 規則

### 限流 zone

key 是 `$binary_remote_addr`，真實性靠 `conf.d/00-cloudflare-realip.conf` 還原訪客 IP（只信任 CF 網段）。

| zone | 速率 | 掛在哪 |
|---|---|---|
| `general` | 30r/s | 所有 location（`/assets/` 除外） |
| `auth` | 10r/m | `api` 的 `/admin/auth`、`/oauth/`；`kawa.homes` 的 `= /api/auth/login`、`/api/auth/passkey/login/` |
| `assets` | 60r/s | `kawa.homes` 的 `/assets/`（web-server 的打包檔，開一頁抓 60～80 個；跟 `general` 共用會害後面的 API 請求 429） |
| `search` | 20r/m | `api` 的 `/blogs`、`kawa.homes` 的 `/` 與 `/api/backend/blogs` |

- `auth` 逐一列「猜憑證」的端點，**不要**改成 `location /api/auth/`：`/api/auth/refresh` 與 `/api/auth/ws-ticket` 會被定期呼叫，套 10r/m 會壞。
- `search` 的 key 是 `map $args`：沒有 `q=` 時 key 為空，limit_req 不計數，所以只對帶 `q=` 的請求生效。
  不要改回 `$arg_q`：它不解碼參數名，`?%71=` 就繞過去了（後端照樣當 `q`）。
  搜尋的 count 半邊無法靠 LIMIT 提早結束，常見詞一次 ≈ 60ms PG CPU，general 的 30r/s 放進來就是單核吃滿。
- `search` **兩個 vhost 都要掛**：blog 搜尋頁的 HTML 由 web-server 走內網打 backend、不經 api vhost。同一 IP 共用額度是刻意的。

#### ⚠ map 只看 `q=`、不看路徑 —— 不是搜尋的 `q=` 要開獨立 location

已拉出、只掛 `general` 的（`conf.d/kawa.homes.conf`）：

- `location /admin`：後台篩選列把 `q` 寫進網址，開頁 / 重新整理會被當搜尋。
  **結尾不可加斜線**：`/admin/` 會被 nginx 301 加斜線、前端再轉回去，無限轉址（只測子頁會漏掉）。
  未登入的請求在 web-server 就被擋，不會變成繞過搜尋限流的門。
- `location /api/backend/`：瀏覽器抓資料的入口，後台篩選與會員錯題搜尋都帶 `q`。
  `/api/backend/blogs` 例外、照掛 search：它打得到公開的文章搜尋，放寬等於開後門。

前端日後新增帶 `q=` 卻不是搜尋的路徑，照這個模式再開一個 location —— 否則症狀是靜默的 429。
`location /_next/` 只給上面「退回前端」的舊 image 用，確定不退回就刪。
拉出來的 location 別自帶 `add_header` / `proxy_set_header`（會整組覆蓋 server 層那些）。

驗證：

```bash
# 一般列表 x15 → 全 200；搜尋 x12 → 6 個 200 後轉 429（burst 5 + 1 個 rate token）
# 圖：連打 10 次應全 200
curl -sI 'https://kawa.homes/image/1920/<media 上的檔名>'
```

### 公開 API 快取（`api_cache`）

只開在 `api.kawa.homes` 的 `location /blogs`（zone 與 map 在 `conf.d/02-proxy.conf`）。網站讀 blog 走內網、
有 web-server 的記憶體快取；這層擋的是「拿 origin IP 直接洪水打公開 API」，那時 PG 沒有任何緩衝。

- **能不能快取由 backend 決定**：沒有 `proxy_cache_valid 200`，只有帶 `Cache-Control`（`routes.rs` 的 `public_cache()`，`s-maxage=60`）
  的回應會被存，不必在 nginx 維護排除清單。
- 帶 `Authorization` 或任何 `Cookie` → 完全繞過（`proxy_cache_bypass` 與 `proxy_no_cache` 都要下，少一個就漏一邊）。
- 帶 `?q=` → 繞過，免得任意關鍵字把 LRU 沖掉。
- **絕不在 server 層開**：這個 vhost 多數是動態端點，server 層開等於預設全可快取，新端點忘了帶 `Cache-Control` 就被靜默共用。
- 後台存檔只會清 web-server 的快取，清不到這一層：直接打公開 API 的人最久等 60 秒。
- 只吃得到重複的匿名 GET（換 `?q=`、換 `Origin` 就 miss），擋的是流量放大與正常尖峰，不是針對性攻擊。

驗證（失效時是靜默的，只會一直 MISS）：

```bash
curl -sI https://api.kawa.homes/blogs | grep -i x-cache-status                    # 第二次應為 HIT
curl -sI 'https://api.kawa.homes/blogs?q=x' | grep -i x-cache-status             # BYPASS
curl -sI https://api.kawa.homes/blogs -H 'Cookie: a=b' | grep -i x-cache-status  # BYPASS
```

沒有 `X-Cache-Status` ＝ 請求沒進到那個 location；一直 MISS ＝ backend 沒送 `Cache-Control`，或快取目錄不可寫
（`docker exec nginx ls -ld /var/cache/nginx/api`，看 `docker logs nginx` 有沒有 `Permission denied`）。

## 效能量測

`scripts/perf-check.sh` —— 換 CF 方案 / 搬機房 / 改快取策略時的前後對照基準。會隨部署 rsync 到 VPS。

```bash
./perf-check.sh           # 使用者視角（CF 節點、TCP/TLS/TTFB、快取狀態、圖片最佳化健檢）
./perf-check.sh origin    # 在 VPS 上跑，量 origin 本身（繞過 CF）
```

**結論：瓶頸不在 origin，而是 CF 免費方案把台灣使用者路由到遠端節點（SJC / SIN，會漂移）。感覺變慢時先跑這支看 colo，不要先查程式。**
腳本會比對本站與 `cloudflare.com` 的 `cf-ray` 節點，後者代表這條線路本來碰得到的最近節點。
⚠ 落點**每條新連線都可能不同**（2026-12-01 HiNet 連 6 次：ATL / PDX ×3 / SJC / BOS），腳本每個網域只取一次 `cf-ray`，
單跑一次的 colo 不具代表性，要多跑幾次再下結論。
能改善的只有路由本身（Argo / 升級方案）；改 DNS-only 會曝露 origin 並失去 DDoS / WAF / 快取，不採用。

基準（2026-11-06，kawa-deb Tokyo，HiNet 固網；`/zh-TW` 當時還是 Next.js 版，換成 Rust 版後還沒重量）：

| 量測點 | `/health` | `/zh-TW` |
|---|---|---|
| origin 直打容器 | ~0ms | 50ms |
| origin 經 nginx+TLS（`perf-check.sh origin`） | 25ms | 69ms |
| client 經 CF（SJC），TTFB 中位 | **584ms** | **631ms** |

到 CF 邊緣 TCP 握手：本站 SJC 141ms、`cloudflare.com`（KHH）18ms。origin 佔整體 4–11%。

## 主機 IPv6：必須整台關掉

Vultr 建機沒勾 Public IPv6 時，**沒有可用的 IPv6 但 IPv6 stack 開著**（`ip -6 addr` 只有 `fe80::`、`ip -6 route` 沒有 default）。
glibc / Go 以為有 v6，對外連線先試 AAAA 再撞牆（`EADDRNOTAVAIL`）。kawa-deb 建機時、裝 Docker 前就已關閉。

**順序不可顛倒**：

1. **先**確認 `nginx/conf.d/*.conf` 沒有 `listen [::]`（repo 已拆）。否則關掉後 nginx
   `socket() [::]:80 failed (97: Address family not supported by protocol)` 起不來，**全站掛掉**。
2. **再**關宿主機 IPv6：

```bash
sudo tee /etc/sysctl.d/99-disable-ipv6.conf <<'EOT'
net.ipv6.conf.all.disable_ipv6 = 1
net.ipv6.conf.default.disable_ipv6 = 1
EOT
sudo sysctl --system
sudo systemctl restart docker   # daemon 的 IPv6 能力只在啟動時探測；會重啟所有容器
```

關了也還在的：

- **dockerd 仍會撥 AAAA**（Go 不套 glibc 的 `AI_ADDRCONFIG`，errno 換成 `ENETUNREACH`）。沒有乾淨的根治 ⇒ 部署的 `docker pull` 重試 3 次。
- compose 裡 backend 的 `sysctls: disable_ipv6` 不是解法，只是衛生與備援。
- 哪天真的設好 IPv6，再把 `listen [::]` 連同 DNS 的 AAAA 一起加回來。

## 對外連線 DNS 抖動

**症狀**：backend 對外請求偶發在連線前失敗，單發、重新 resolve 就通。三種 errno 是同一件事：

| errno | 意義 |
|---|---|
| `os error 99`（`EADDRNOTAVAIL`） | 解析只回 AAAA、沒有 A → 沒有 v4 可退 |
| `Name or service not known`（`EAI_NONAME`） | A / AAAA 都沒拿到 |
| `No address associated with hostname`（`EAI_NODATA`） | 回了但沒有可用 family |

**研判根因**：Docker 內嵌 DNS（127.0.0.11）把一次解析拆成 A 與 AAAA 兩個上游查詢，掉一個就只回另一個。
最容易掉的時機是容器剛重啟（冷快取）與 **cron tick 的 `:00.x`**（多支 job 同秒並行解析）。「為什麼會掉」仍未解釋。

**已上線的防護**（改任何一項前先讀 `INCIDENTS.md` 對應段落）：

- compose backend 的 `dns_opt: [single-request-reopen, timeout:2, attempts:3]`（只對 glibc 有效）
- `utils/reqwest.rs::send_retrying`：**4 次 / 指數 250-500-1000ms**，重試會重新 resolve；只重試 `is_connect()`（含 3 秒 `connect_timeout`），整體 30 秒逾時不重試
- `services/email.rs`：**3 次 / 線性 300-600ms**
- 兩者都只重試「還沒送達對方」的失敗，免得通知寄兩次
- 部署的 `docker pull` 重試 3 次

**監控**：`scripts/kawa-logs logs -q "對外請求暫時性失敗"`，要盯的是 **「第 3/4 次」**。出現了代表重試吃不下，
才往宿主機 `/etc/resolv.conf` 與內嵌 DNS 上游查。

**不要做**（都試過或推翻過）：

- **不要加 `dns: [8.8.8.8, …]`**：它要修的「死的 v6 上游」是清單尾端的 fallback，正常路徑碰不到。
- **不要用 reqwest `local_address(0.0.0.0)` 只走 IPv4**：AAAA-only 的答案濾完是空清單，照樣失敗。
- **不要隨手放寬 `send_retrying` 預算**：GitHub 登入序列打 3 支對外 API，最壞約 41 秒，要留在 60 秒 request timeout 內。
- **不要用 alpine 測 DNS 行為**：musl 會自己濾 AAAA。要測用 `debian:13-slim`（與 backend 同版 glibc）：看 backend 實際行為用 `--network container:backend`（連 `dns_opt` 一起繼承）；要 A/B `dns_opt` 用 `--network kawa_edge`（腳本見 `INCIDENTS.md`）。

**下一步（未做）**：reqwest 的 `hickory-dns` feature。換之前確認 `database` / `valkey` 仍由 127.0.0.11 解析。

## 異地備份（B2）

`scripts/backup.sh` 每天台北 03:30 由 systemd timer 觸發：`pg_dump -Fc` 加 `uploads/` tar，上傳到 Backblaze B2 的
`daily/<台北日期>/db.dump`、`uploads.tar`。`torrents/`、`valkey/`、`env/` 不備份（torrents 可重抓；valkey 全是會過期的暫時資料，沒了只是登出；env 是秘密值，存在密碼管理器）。

**`kawa.env` 與 B2 key 的副本要放在密碼管理器**：主機整台沒了，這兩樣不在任何備份裡。

保留與防刪全靠 bucket 設定，腳本只上傳、從不刪除：

| bucket 設定 | 值 | 理由 |
|---|---|---|
| Object Lock | 啟用，預設保留 30 天（compliance） | 期間內任何人（含 Master Key）都刪不掉、不能縮短；key 外流或主機被入侵也救得回來。**不要設長**，鎖住的量一定要付錢 |
| 生命週期 | 前綴留空，上傳後 31 天隱藏、隱藏後 1 天刪 | 比鎖多 1–2 天，刪的時候鎖已過期 |
| Application Key | 只開給這個 bucket、Read and Write | 不用 Master Key |
| Caps & Alerts | 全部 $0 | 未綁卡的免費額度：儲存 10GB、下載每天 1GB、B/C 類交易每天 2,500 次 |

容量：2026-12 一份約 150MB（uploads 113MB + dump），31 份約 4.7GB。**uploads 超過約 250MB 時 31 份會頂到 10GB**，
到時改成 uploads 增量鏡像（獨立前綴、不套生命週期），或綁卡（超出部分 $6.95/TB·月）。

### 安裝（新機一次）

```bash
# 照 env.example/backup.env 填 key（值不加引號）
install -m 600 /dev/null /srv/kawa/env/backup.env && nano /srv/kawa/env/backup.env

sudo cp ~/kawa-deploy/systemd/kawa-backup.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now kawa-backup.timer
sudo systemctl start kawa-backup.service     # 立刻跑一次，確認通過
journalctl -u kawa-backup -n 30 --no-pager   # 要看到 backup OK
systemctl list-timers kawa-backup.timer      # 下次觸發時間
```

腳本本身隨部署更新；`systemd/` 底下的檔案改了才要重新 `cp` + `daemon-reload`。

`BACKUP_PING_URL` 選填（healthchecks.io 之類）：開始打 `/start`、成功打本身、失敗打 `/fail`，一天沒收到成功就寄信。
沒設的話靠巡檢：腳本成功時會 touch `/srv/kawa/last-backup`，超過 26 小時沒更新就記一筆異常（不會主動通知），原因看 `journalctl -u kawa-backup`。

### 從備份還原

```bash
set -a; . /srv/kawa/env/backup.env; set +a
RC="docker run --rm --env-file /srv/kawa/env/backup.env -e RCLONE_CONFIG=/dev/null -v /var/tmp/restore:/data rclone/rclone:1.76.1"
mkdir -m 700 /var/tmp/restore                              # 裡面會有整份會員資料，別讓其他帳號讀
$RC lsf ":b2:$B2_BUCKET/daily/"                          # 列出可用日期
$RC copy ":b2:$B2_BUCKET/daily/2026-12-13" /data -v      # 下載到 /var/tmp/restore
```

⚠️ 免費額度下載**每天 1GB**，超過會被擋，要先到 Caps & Alerts 調高（需綁卡）。

**DB**：backend 一定要停著。它啟動就跑 migration，空庫會先被建表，pg_restore 會撞上。

```bash
cd ~/kawa-deploy
docker compose stop backend
# 既有機器：先砍掉重建空庫（新機首次起 database 就是空庫，跳過這行）
docker exec database psql -d postgres -c "DROP DATABASE kawa WITH (FORCE)" -c "CREATE DATABASE kawa OWNER kawa"
docker exec -i database pg_restore -d kawa --no-owner --exit-on-error < /var/tmp/restore/db.dump
```

**uploads**：在容器裡解，檔案擁有者照原樣（root）：

```bash
docker run --rm --network none -i -v /srv/kawa:/srv/kawa --entrypoint tar rclone/rclone:1.76.1 \
  -C /srv/kawa -xf - < /var/tmp/restore/uploads.tar
docker compose up -d && sudo rm -rf /var/tmp/restore   # 檔案是容器裡的 root 寫的
```

**還原演練**（每季一次，不碰正式庫）：下載最新一份後，在臨時容器還原並抽查筆數。

```bash
docker run -d --name restore-test -m 256m -e POSTGRES_USER=kawa -e POSTGRES_DB=kawa -e PGUSER=kawa \
  -e POSTGRES_PASSWORD=x postgres:18.7-alpine && sleep 10
docker exec -i restore-test pg_restore -d kawa --no-owner --exit-on-error < /var/tmp/restore/db.dump
docker exec restore-test psql -d kawa -Atc "select count(*) from users"
docker rm -fv restore-test && sudo rm -rf /var/tmp/restore
```

## 巡檢

`scripts/patrol.py` 每 5 分鐘由 systemd timer 觸發。異常記進 `logs` 表（`target = patrol`）：開始記一筆 ERROR、恢復記一筆 WARN，
在後台 `/admin/logs` 或 `scripts/kawa-logs errors` 看。只檢查與記錄，不修復、不重啟。

⚠ **不會主動通知**，要自己去看。PG 或整台主機掛掉時也寫不進去：前者只留在 `journalctl -u kawa-patrol`（PG 恢復時還沒解決的異常才會補記），後者什麼都不會留下。

| 檢查 | 何時算異常 |
|---|---|
| `kawa.homes/zh-TW`、`api.kawa.homes/health`（走公開網址，含 DNS 與 Cloudflare） | 重試 3 次都失敗 |
| 來源站憑證（直連本機 nginx；瀏覽器看到的是 Cloudflare 那張） | 無效，或剩不到 21 天（certbot 在剩 30 天時就該續了） |
| 主機 | 磁碟 ≥ 85%；沒有 swap；連續兩次可用記憶體 < 8% 或 swap ≥ 60% |
| 異地備份 | 超過 26 小時沒成功（看 `/srv/kawa/last-backup` 的時間；檔案還不存在就從第一次巡檢起算） |
| 六個容器 | 沒在跑；自己重啟過；連續兩次記憶體 ≥ 上限的 90%；兩次巡檢之間磁碟讀寫 ≥ 10GB（撞上限的回收活鎖沒有 log 也不重啟，只剩這個訊號，見 `INCIDENTS.md`） |
| 檢查本身跑不了（含 PG 查不到；`/health` 刻意不查 DB，PG 掛掉靠寫不進容器用量發現） | 連續兩次 |

- 門檻是腳本開頭的常數。
- 某項檢查自己跑失敗時，沿用它上次報過的異常，不會誤記成已恢復。
- 各容器的記憶體、swap、CPU、磁碟讀寫、重啟次數每次寫進 PG `container_metrics`，在後台 `/admin/metrics` 看趨勢。
- web-server 的 stderr 每次搬進 `logs` 表（`target = web_server`、一律 WARN、每次最多 200 行）。最多晚 5 分鐘；部署重建容器時，上次巡檢之後的幾行會漏掉。沒有 `request_id`。

### 安裝（新機一次）

```bash
/usr/bin/python3 --version   # 要 3.8 以上（只用標準函式庫）；沒有就 sudo apt install -y python3
sudo cp ~/kawa-deploy/systemd/kawa-patrol.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now kawa-patrol.timer
sudo systemctl start kawa-patrol.service     # 立刻跑一次
journalctl -u kawa-patrol -n 30 --no-pager   # 要看到 patrol OK，且六個容器都有數字
```

腳本隨部署更新；`systemd/` 底下的檔案改了才要重新 `cp` + `daemon-reload`。停用：`sudo systemctl disable --now kawa-patrol.timer`，不影響網站。

## 新機 OS 準備（Debian 13）

bootstrap 與搬家共用的主機層步驟。主機只負責「開機、跑 docker、收安全更新」，其餘都在容器裡。

- 選 Debian 13（trixie）：1G 記憶體下沒有 snapd、預設服務少、核心安全修補快；代價是沒有免費 livepatch（靠自動重開機）。
- **EOL：一般安全支援約到 2028-08，LTS 約到 2030-06。到期前一年開始規劃換機。**
  舊機淘汰的原因不是發行版，而是沒開自動更新、沒人盯 EOL。

### 1. 使用者與 SSH

```bash
# root 身分
apt update && apt install -y sudo
adduser --uid 1001 kawa && usermod -aG sudo kawa
```

- **kawa 的 uid 固定 1001**（gid 也要對上，`id kawa`）。搬家用 `--numeric-ids` 原樣保留擁有者，uid 對不上，
  `/srv/kawa` 裡 kawa 的檔案到新機會變成別人的。
- 本機公鑰與 **CI `SSH_PRIVATE_KEY` 對應的公鑰**都要放進 kawa 的 `authorized_keys`，否則部署連不上。

主機名稱：Vultr cloud-init 每次開機會用範本重產 `/etc/hosts`；沒寫進去的話 `sudo` 報 `unable to resolve host`。

```bash
sudo hostnamectl set-hostname kawa-deb
echo 'preserve_hostname: true' | sudo tee /etc/cloud/cloud.cfg.d/99-kawa.cfg
# /etc/hosts 要改 cloud-init 的範本，直接改 /etc/hosts 重開機就沒了
echo '127.0.1.1 kawa-deb' | sudo tee -a /etc/cloud/templates/hosts.debian.tmpl
echo '127.0.1.1 kawa-deb' | sudo tee -a /etc/hosts
```

⚠️ `cloud.cfg.d` 寫 `manage_etc_hosts: false` 沒用：Vultr vendor-data（`/var/lib/cloud/instance/vendor-cloud-config.txt`）
的 `manage_etc_hosts: true` 優先權較高。`preserve_hostname` 則有效。

Vultr 的 Debian 13 映像檔內建 `linuxuser`（uid 1000、**在 sudo 群組**、密碼鎖住），用不到就刪：

```bash
sudo passwd -S linuxuser          # 第二欄 L = 密碼鎖住
sudo deluser --remove-home linuxuser
```

確認 kawa 能用金鑰登入、`sudo -v` 能過之後，**才**關閉密碼與 root 登入（順序反了只剩供應商網頁 console 能救）：

```bash
sudo tee /etc/ssh/sshd_config.d/00-kawa.conf <<'EOT'
PermitRootLogin no
PasswordAuthentication no
EOT
sudo sshd -t && sudo systemctl reload ssh   # Debian 的 unit 叫 ssh
sudo sshd -T | grep -Ei '^(permitrootlogin|passwordauthentication)'   # 兩個都要是 no
```

檔名一定要 `00-` 開頭：`sshd_config.d/` 照檔名讀、**第一次出現的值為準**，cloud-init 的 `50-cloud-init.conf` 可能寫著
`PasswordAuthentication yes`。用 `sshd -T` 看實際值，不要只看檔案。

### 2. 基本套件、IPv6、swap

```bash
sudo apt install -y rsync curl ca-certificates
```

- **IPv6**：`ip -6 route | grep '^default'` 沒輸出就照「主機 IPv6」節關掉。**在裝 Docker 之前關**，省一次 `restart docker`。
- **swap（1 核 1G 必開）**：先 `sudo swapon --show`。Vultr 映像檔已內建 2.3G `/swapfile` 與 fstab，那就只做 swappiness 兩行；
  重複建會 `Text file busy` 還在 fstab 多一行。

  ```bash
  # 沒有 swap 時才做這三行
  sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  # 一律做
  sudo sysctl -w vm.swappiness=10 && \
    echo 'vm.swappiness=10' | sudo tee /etc/sysctl.d/99-swappiness.conf
  free -h   # SwapTotal 不能是 0
  ```

### 3. Docker（官方 apt 來源，不用 Debian 的 `docker.io`）

先到 https://docs.docker.com/engine/install/debian/ 確認支援清單有目前的 Debian 版本：

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources <<EOT
Types: deb
URIs: https://download.docker.com/linux/debian
Suites: $(. /etc/os-release && echo "$VERSION_CODENAME")
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOT
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker kawa                         # 重新登入後生效
docker compose version && systemctl is-enabled docker   # 必須 enabled，開機才會自動起容器
```

Docker 的 apt 來源不在 unattended-upgrades 範圍內，daemon 只手動升級 —— 刻意的，daemon 一升級全部容器都會重啟。

### 4. fail2ban

```bash
sudo apt install -y fail2ban python3-systemd
sudo tee /etc/fail2ban/jail.local <<'EOT'
[sshd]
enabled  = true
port     = ssh
filter   = sshd[mode=aggressive]
backend  = systemd

maxretry = 3
findtime = 600
bantime  = 1h
bantime.increment = true
bantime.factor    = 24
bantime.maxtime   = 8w
EOT
sudo systemctl restart fail2ban
```

- `backend = systemd` 必要：Debian 12 起預設沒有 rsyslog / `/var/log/auth.log`。
- `mode=aggressive` 必要：關掉密碼登入後，掃描器只留下 `Connection closed by authenticating user root ... [preauth]`，
  `mode=normal` 不算這種紀錄。比較：`sudo fail2ban-regex systemd-journal "sshd[mode=normal]" | grep -A1 '^Lines'`（換成 aggressive 再跑一次）。
- 遞增 ban 而非永久 ban：永久 ban 會讓 `fail2ban.sqlite3` 單向長大。
- 副作用：自己在金鑰密碼提示時按 Ctrl+C 也算一次失敗。被 ban 了從網頁 console 跑 `fail2ban-client set sshd unbanip <IP>`。

**驗證（靜默失敗型設定，一定要做）**：從別台 `ssh no-such-user@新機` 失敗**一次**（連三次會 ban 到自己），
`sudo fail2ban-client status sshd` 的 `Total failed` 要增加。不動就 `sudo journalctl -u ssh -n 20` 看 log 有沒有進 journal。

### 5. 自動安全更新 + 自動重開機

```bash
sudo apt install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades   # 選 Yes
sudo tee /etc/apt/apt.conf.d/52kawa-reboot <<'EOT'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "20:00";
EOT
sudo unattended-upgrade --dry-run --debug 2>&1 | grep -i 'allowed origins'   # 要看到 Debian-Security
```

- `Automatic-Reboot-Time` 用主機時區（`timedatectl`）；UTC 的 `20:00` 是台灣 04:00。只有需要重開的更新（多半是核心）才會重開，每月 0–2 次。
- 重開不會登出：docker 正常停容器時 valkey 會寫 RDB，開機後讀回（見「邊界原則」）。

確認某個 CVE 補上沒，用 `debsecan` 列出「Debian 已修、這台還沒裝」的套件（沒輸出 = 都補上了）：

```bash
sudo apt install -y --no-install-recommends debsecan   # 一定要加，不然會順便裝 exim4 並監聽 :25
sudo sed -i 's/^[^#]/#&/' /etc/cron.d/debsecan          # 關掉附帶的排程：主機沒有 MTA，掃描結果只會被丟掉
debsecan --suite trixie --only-fixed --format packages
uname -r; [ -e /var/run/reboot-required ] && echo 等重開機   # 核心要重開機才生效
```

### 6. 驗收

```bash
grep PRETTY /etc/os-release; uname -r
free -h                                   # Swap 不是 0
ip -6 route                               # 應該沒有輸出
docker compose version; systemctl is-enabled docker
sudo fail2ban-client status sshd
systemctl list-timers apt-daily-upgrade.timer
```

## 全新機器 bootstrap

### 0. 前提

- 新 VPS 照「新機 OS 準備」做完。
- Cloudflare DNS：`kawa.homes`、`*.kawa.homes`、`www.kawa.homes` 三筆 A record（橘雲）指向 VPS；SSL/TLS **Full (Strict)**。
  除了 `api` / `axum` / `media`，其他子網域（含 `www`）一律由 nginx 301 到 `kawa.homes`（`conf.d/kawa.homes.conf`）。
  `api` / `axum` / `media` 都走 `*` 萬用紀錄；憑證是 `kawa.homes` + `*.kawa.homes` wildcard，新增子網域不用重簽。
- 取代舊機時：GitHub secrets 更新 `VULTR_HOST` / `VULTR_USERNAME` / `SSH_PRIVATE_KEY`（三條 CI 共用）。

### 1. 建持久層

```bash
sudo install -d -o kawa -g kawa /srv/kawa /srv/kawa/env
```

照 `env.example/kawa.env` 建 `/srv/kawa/env/kawa.env`。**新站產新值不抄舊值**：`JWT_SECRET` 新隨機字串、
`POSTGRES_PASSWORD` 自訂（首次啟動用它初始化空庫，`DATABASE_URL` 內密碼要同步）、OAuth secrets 沿用既有 app。
`kawa.env` 與 `cloudflare.ini` 都要 `chmod 600`。

### 2. 部署設定、起服務

```bash
# 本機
rsync -av deploy/ kawa@新VPS:~/kawa-deploy/
# VPS
cd ~/kawa-deploy && docker compose up -d
```

此時 **nginx 起不來是正常的**（憑證還不存在）。

### 3. 發憑證

```bash
bash shells/issue-cert.sh && docker compose restart nginx
```

憑證進 `kawa_letsencrypt` volume，之後 certbot 每 12h 自動 renew、nginx 每 6h reload。DNS-01 不依賴流量在哪台。

### 4. 建第一個 admin（手動 SQL）

migration 啟動時自動跑完，`roles` / `permissions` 有 seed，但 **users 沒有**，而 `POST /admin/users` 在認證牆後 —— 第一個帳號只能手動塞。
要多一位 super_admin 也走這條。

⚠️ **登入帳號是 `name`，不是 email**：`users.name` 是 `NOT NULL` 無預設，登入查 `WHERE name = $1`；email 選填。

```bash
# 產 bcrypt hash
docker run --rm python:3-alpine sh -c "pip -q install bcrypt && python -c \"import bcrypt;print(bcrypt.hashpw(b'你的密碼', bcrypt.gensalt()).decode())\""

docker exec -it database psql -U kawa -d kawa -c "
  INSERT INTO users (name, email, password) VALUES ('admin', 'you@example.com', '<上面的hash>');
  INSERT INTO user_roles (user_id, role_id)
    SELECT u.id, r.id FROM users u, roles r
    WHERE u.name = 'admin' AND r.name = 'super_admin';
"
```

### 5. 後台補 runtime 設定

登入 `/admin` → settings：OAuth client id / redirect URL、SMTP 帳密等（存 `app_settings`，OAuth / SMTP 要填真值才能用）。

### 6. 開異地備份與巡檢

照「異地備份（B2）→ 安裝」，再照「巡檢 → 安裝」開巡檢。從備份重建（不是全新站）的話，第 2 步只起 `database`，照「從備份還原」灌完再 `up -d`，跳過第 4、5 步。

## 換 VPS 搬家 runbook

把活著的站台搬到新 VPS。**`/srv/kawa` 原樣搬過去，產出值（JWT / 密碼 / OAuth）不重產。**

不用碰的東西：

- **Registrar 不參與**：DNS 權威在 Cloudflare（`dig NS kawa.homes` → `*.ns.cloudflare.com`）。
- **沒有 DNS 傳播延遲**：橘雲下對外 A record 永遠是 CF 邊緣 IP，換機只改 CF 的回源 IP，近乎即時。
- **PG 同大版本不需 dump/restore**，直接搬 `dbdata/`。

### 0. 新機前置（站台不中斷）

**`dbdata` 還沒搬之前，不要在新機跑 `docker compose up`**：PG 會在空目錄建新庫，backend 還會在上面跑 migration。

- 照「新機 OS 準備」做完，第 6 步驗收全過。
- `sudo install -d -o kawa -g kawa /srv/kawa`；kawa 加入 `www-data` 群組：`sudo usermod -aG www-data kawa`。

```bash
# 本機：部署設定先同步
rsync -av deploy/ kawa@新VPS:~/kawa-deploy/
```

⚠️ **`/srv/kawa` 不能用一般使用者 rsync**：`dbdata/` 擁有者是 uid 70、`0700`。兩端都以 root 執行並加 `--numeric-ids`。
做法是**舊機 root 推到新機**，新機那端透過 kawa 的 SSH + 暫時的免密碼 `sudo rsync`：

```bash
# 新VPS：暫時允許 kawa 免密碼 sudo rsync（搬完就刪）
echo 'kawa ALL=(root) NOPASSWD: /usr/bin/rsync' | sudo tee /etc/sudoers.d/kawa-rsync

# 舊VPS（kawa）：產一把金鑰，公鑰加進新機 kawa 的 authorized_keys
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ''

# 舊VPS（root）：測試整條路徑，要印出 rsync 版本
ssh -i /home/kawa/.ssh/id_ed25519 kawa@新VPS 'sudo -n rsync --version | head -1'

# 舊VPS（root）：預熱 dbdata 以外的檔案（可重複跑）
rsync -a --numeric-ids --exclude dbdata/ --info=progress2 \
  -e "ssh -i /home/kawa/.ssh/id_ed25519" --rsync-path="sudo rsync" \
  /srv/kawa/ kawa@新VPS:/srv/kawa/
```

`env/` 搬過去之後才能做這步（compose 要讀 `kawa.env`，發憑證要 `cloudflare.ini`）：

```bash
# 新VPS：驗證 compose、先拉 image、先申請憑證（DNS-01 只起 certbot）
cd ~/kawa-deploy
docker compose config --quiet && docker compose pull
bash shells/issue-cert.sh
```

### 1. 停站、搬資料（停機開始）

```bash
# 舊VPS：停站
cd ~/kawa-deploy && docker compose down

# 舊VPS（root）：推完整 /srv/kawa（含 dbdata；--delete 對齊，增量只補差異）
rsync -a --numeric-ids --delete --info=progress2 \
  -e "ssh -i /home/kawa/.ssh/id_ed25519" --rsync-path="sudo rsync" \
  /srv/kawa/ kawa@新VPS:/srv/kawa/
```

### 2. 新機起服務

```bash
cd ~/kawa-deploy && docker compose up -d && docker compose ps
sudo rm /etc/sudoers.d/kawa-rsync     # 撤掉暫時權限
```

### 3. 切流量（Cloudflare）

- CF dashboard → DNS → Records：三筆 A record 的回源 IP 改成新機。橘雲與 Full (Strict) 維持。`_domainconnect` CNAME 不用動。
- GitHub secrets 改 `VULTR_HOST`（CI 用 kawa 登入；新機 kawa 的 `authorized_keys` 有同一把公鑰的話，只需改這個）。

### 4. 驗證與善後

```bash
docker compose ps                       # 六個服務 Up、database healthy
curl -sI https://kawa.homes | head -1
curl -s https://api.kawa.homes/health   # {"status":"ok"}（根路徑無路由回 404 是正常的，別拿 / 當探針）
# 瀏覽器：前台登入（驗 JWT_SECRET）、後台登入、WS 頁面、圖片 / torrent 讀取
```

- 從新機 kawa 的 `authorized_keys` 移除舊機金鑰（`sed -i '/kawa@<舊機hostname>/d' ~/.ssh/authorized_keys`）：留著的話舊機被入侵就能登入新機。
- 確認 `kawa.env` 是 `600`（`rsync -a` 會把舊權限原樣帶過來）。
- 新機裝備份 timer（「異地備份（B2）→ 安裝」；`backup.env` 已隨 `/srv/kawa` 搬過來），舊機 `sudo systemctl disable --now kawa-backup.timer`，免得兩台同時寫同一天。
- 新機照「巡檢 → 安裝」裝好巡檢 timer。
- 站台穩定幾天後才退租舊機；退租前盤點 `/srv/kawa` 以外有沒有自訂 cron / 服務 / 未 push 的東西。
- **回滾**：CF 回源 IP 指回舊機 + GitHub secrets 還原 + 舊機 `compose up -d`。

## PG 大版本升級

資料目錄跨大版本不相容，走 dump/restore；同一停機窗口內完成：

compose 先只在 VPS 的 `~/kawa-deploy` 上改，**還原完成才 push repo**：先 push 的話 CI 會把 backend 一起起來，它在空庫先跑 migration，還原就撞表。
期間也不要 push 其他會部署的改動。

1. 先停寫入再 dump，否則 dump 之後的留言、紀錄都會不見：`docker compose stop web-server backend`，
   `docker exec database pg_dump -U kawa -d kawa > ~/kawa-pgN-dump.sql`，確認指令成功、檔尾有 `PostgreSQL database dump complete`。
2. `docker compose down`，舊資料目錄改名保留：`docker run --rm -v /srv/kawa:/d alpine mv /d/dbdata /d/dbdata-pgN`。
3. 改 VPS 上 compose 的 image（注意新版的掛載點佈局），`docker compose up -d database` 等 healthy，
   `docker exec -i database psql -U kawa -d kawa -v ON_ERROR_STOP=1 < ~/kawa-pgN-dump.sql`。
4. `docker compose up -d`，驗證後把同樣的 compose 改動 push 上 repo（不 push 的話，下次部署會蓋回舊版）。穩定幾天再刪 `dbdata-pgN` 與 dump。

**回滾**：`down` → 刪新 `dbdata`、把 `dbdata-pgN` 改回 → 舊版 compose `up -d`。
17 → 18 時一併做過 migration squash（`_sqlx_migrations` 改 baseline 單筆），完整步驟見 `git log -S 20260702000000_baseline -- deploy/README.md`。
