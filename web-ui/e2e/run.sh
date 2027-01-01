#!/usr/bin/env bash
# 本機 E2E 一鍵跑：一次性 PG / Valkey 容器（版本同 production） → 後端（cargo run）→ 灌 seed → 建置並起 web-server → playwright test → 全部收掉。
# 用法（在 web-ui/）：
#   pnpm e2e                       全部跑
#   pnpm e2e roster                只跑檔名含 roster 的
#   pnpm e2e --grep 權限           其餘參數原樣交給 `playwright test`
# 第一次用先跑 e2e/install-browser.sh。說明見 ARCHITECTURE.md「工具鏈」。
#
# 全部用獨立的埠與容器名，跟本機開發中的 PG / Redis / 後端 / web-server 不衝突；JWT_SECRET 也是測試專用值，
# 不讀 backend/.env 的秘密（process env 優先於 .env 檔）。
set -euo pipefail
cd "$(dirname "$0")/.."
WEB_UI=$PWD
BACKEND=$(cd ../backend && pwd)
ART=$WEB_UI/e2e/.artifacts

# 埠別挑 49152 以上：Docker Desktop（WSL）在 Windows 那側常被 Hyper-V 保留，bind 會被拒
PG_PORT=15432
REDIS_PORT=16379
BACKEND_PORT=18057
WEB_PORT=13100
export E2E_BACKEND_PORT=$BACKEND_PORT
export E2E_PG=kawa-e2e-pg
export E2E_REDIS=kawa-e2e-redis
export E2E_BASE_URL=http://localhost:$WEB_PORT   # 用 localhost 不用 127.0.0.1：Secure cookie 只在 localhost 這個 secure context 收得下
export E2E_JWT_SECRET=e2e-only-jwt-secret-do-not-use-elsewhere-0123456789
export E2E_WEB_UI=$WEB_UI

for port in $PG_PORT $REDIS_PORT $BACKEND_PORT $WEB_PORT; do
    if ss -ltn "sport = :$port" | grep -q LISTEN; then
        echo "✗ 埠 $port 已被占用（上一輪沒收乾淨？docker ps / ss -ltnp 看一下）" >&2
        exit 1
    fi
done

# 條件打錯、一個測試都沒選到：先擋下來，不要等環境起完才知道
CONFIG=${E2E_CONFIG:-e2e/playwright.config.ts}   # e2e/shots.sh 借這整套環境跑截圖（e2e/shots.config.ts）
pnpm exec playwright test -c "$CONFIG" --list "$@" >/dev/null || { echo "✗ 沒有符合的測試：$*" >&2; exit 1; }

BACKEND_PID=""
WEB_PID=""
cleanup() {
    # setsid 起的程序自成一個 process group，整組砍才收得到 cargo 底下的後端
    [ -n "$WEB_PID" ] && kill -- "-$WEB_PID" 2>/dev/null || true
    [ -n "$BACKEND_PID" ] && kill -- "-$BACKEND_PID" 2>/dev/null || true
    docker rm -f "$E2E_PG" "$E2E_REDIS" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# wait_for <說明> <秒數> <pid 或空字串> <指令...>：指令成功就回；pid 死掉或逾時就失敗
wait_for() {
    local what="$1" secs="$2" pid="$3"
    shift 3
    for _ in $(seq "$secs"); do
        "$@" >/dev/null 2>&1 && return 0
        if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
            echo "✗ $what 啟動失敗，log 在 $ART/" >&2
            return 1
        fi
        sleep 1
    done
    echo "✗ $what 等了 ${secs}s 還沒好，log 在 $ART/" >&2
    return 1
}

rm -rf "$ART"
mkdir -p "$ART"

# 映像檔版本跟 production 同一份來源（deploy/docker-compose.yml），升級時 E2E 自動跟上、測的就是線上那套
COMPOSE=$WEB_UI/../deploy/docker-compose.yml
compose_image() {
    local image
    image=$(sed -nE "s|^[[:space:]]*image:[[:space:]]*($1:[^[:space:]]+).*|\1|p" "$COMPOSE" | head -1)
    if [ -z "$image" ]; then
        echo "✗ $COMPOSE 找不到 $1 的 image（compose 改了寫法？）" >&2
        exit 1
    fi
    echo "$image"
}
PG_IMAGE=$(compose_image postgres)
CACHE_IMAGE=$(compose_image valkey/valkey)

echo "▸ 起 PG / Valkey 容器（$PG_IMAGE、$CACHE_IMAGE）"
docker run -d --rm --name "$E2E_PG" -e POSTGRES_USER=kawa -e POSTGRES_PASSWORD=e2e -e POSTGRES_DB=kawa \
    -p "127.0.0.1:$PG_PORT:5432" "$PG_IMAGE" >/dev/null
# valkey 映像檔的 redis-cli 是 valkey-cli 的連結，fixtures.ts 的 redis() 照用
docker run -d --rm --name "$E2E_REDIS" -p "127.0.0.1:$REDIS_PORT:6379" "$CACHE_IMAGE" >/dev/null
wait_for "PostgreSQL" 60 "" docker exec "$E2E_PG" pg_isready -U kawa -d kawa

echo "▸ 起後端（cargo run，第一次要編譯會比較久；log: $ART/backend.log）"
(
    cd "$BACKEND"
    DATABASE_URL="postgres://kawa:e2e@127.0.0.1:$PG_PORT/kawa" \
    REDIS_URL="redis://127.0.0.1:$REDIS_PORT" \
    JWT_SECRET="$E2E_JWT_SECRET" \
    APP_HOST=127.0.0.1 APP_PORT=$BACKEND_PORT \
    UPLOAD_PATH="$ART/uploads" \
    exec setsid bash -c 'while cargo run; do :; done'   # 正常關機（SIGTERM）就重開，同 production 的重啟；啟動失敗則結束
) >"$ART/backend.log" 2>&1 &
BACKEND_PID=$!
wait_for "後端" 900 "$BACKEND_PID" curl -sf -m 2 "http://127.0.0.1:$BACKEND_PORT/settings/public"

echo "▸ 灌 seed（migration 已由後端啟動時跑完）"
docker exec -i "$E2E_PG" psql -q -v ON_ERROR_STOP=1 -U kawa -d kawa <"$WEB_UI/e2e/seed.sql"

export API_URL=http://127.0.0.1:$BACKEND_PORT
export API_PUBLIC_URL=$API_URL
export WS_URL=ws://127.0.0.1:$BACKEND_PORT

RUST=$WEB_UI/../web-server
echo "▸ 建置並起 web-server（log: $ART/build.log、$ART/web.log）"
{ "$RUST/build-web.sh" && cargo build --release --manifest-path "$RUST/Cargo.toml"; } >"$ART/build.log" 2>&1 \
    || { echo "✗ 建置失敗，見 $ART/build.log" >&2; exit 1; }
LISTEN=127.0.0.1:$WEB_PORT setsid "$RUST/target/release/web-server" >"$ART/web.log" 2>&1 &
WEB_PID=$!
wait_for "web-server" 10 "$WEB_PID" curl -sf -m 2 "http://localhost:$WEB_PORT/health"

# install-browser.sh 在缺系統 lib 的機器（無 sudo 的 WSL）會把 lib 解到 e2e/.deps；只給瀏覽器用，不影響上面的程序
LIBROOT=$WEB_UI/e2e/.deps/libroot/usr/lib/x86_64-linux-gnu
if [ -d "$LIBROOT" ]; then
    export LD_LIBRARY_PATH="$LIBROOT${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

echo "▸ playwright test"
status=0
if [ -n "${E2E_CONFIG:-}" ]; then
    pnpm exec playwright test -c "$CONFIG" "$@" || status=$?
else
    # 逐頁檢查先跑（可以同時跑好幾個），會改資料的再一個一個跑；前一批失敗，後一批照跑
    for part in pages flows; do
        E2E_PART=$part pnpm exec playwright test -c "$CONFIG" --pass-with-no-tests "$@" || status=$?
    done
fi

# 伺服器端缺翻譯只印 log、畫面照樣出得來（瀏覽器端的由 smoke.e2e.ts 從 console 抓）
SERVER_ERRORS="missing message|panicked"
if grep -qiE "$SERVER_ERRORS" "$ART/web.log"; then
    echo "⚠ web.log 有伺服器端錯誤：" >&2
    grep -iE "$SERVER_ERRORS" "$ART/web.log" | head -20 >&2
    [ "$status" -eq 0 ] && status=1
fi
exit "$status"
